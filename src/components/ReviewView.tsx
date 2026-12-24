import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";
import { useApp } from "@/lib/store";
import { useShallow } from "zustand/react/shallow";
import { parseGame, prettyTermination, userColor, type GameMeta, type ParsedGame } from "@/lib/games";
import { buildReview, fmtEval, posEvalWhite, pvToSan, sanFromUci, type MoveReview, type PositionEval, type Review } from "@/lib/analysis";
import { ENGINE_SPECS, type EngineLine } from "@/lib/stockfish";
import { MAIA_MODELS, maia, type MaiaModelId, type MaiaPrediction } from "@/lib/maia";
import { cn } from "@/utils/cn";
import { Board, type Arrow } from "./Board";
import { EvalGraph } from "./charts";
import { Button, Chip, CLS, ClsBadge, Icon, ProgressBar, SectionTitle, Spinner, Tabs, fmtClock } from "./ui";
import { ReportPanel } from "./Report";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const SPREAD = [1100, 1500, 1900, 2300];

interface Branch {
  fromPly: number;
  ucis: string[];
  sans: string[];
  fens: string[];
  idx: number;
}

function labGame(startFen: string): ParsedGame {
  const meta: GameMeta = {
    id: "lab",
    url: "",
    pgn: "",
    timeControl: "-",
    timeClass: "rapid",
    endTime: Date.now() / 1000,
    rated: false,
    white: { username: "White", rating: 1500, result: "" },
    black: { username: "Black", rating: 1500, result: "" },
    result: "*",
    termination: "",
  };
  return { meta, startFen, moves: [], fens: [startFen] };
}

/* ───────────────────── live hooks ───────────────────── */

function useLiveEngine(fen: string, enabled: boolean, multipv: number) {
  const loadEngine = useApp((s) => s.loadEngine);
  const [state, setState] = useState<{ fen: string; lines: EngineLine[]; depth: number; nps: number; done: boolean }>({ fen: "", lines: [], depth: 0, nps: 0, done: false });
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const ac = new AbortController();
    (async () => {
      let eng;
      try {
        eng = await loadEngine();
      } catch {
        return;
      }
      if (cancelled) return;
      try {
        const c = new Chess(fen);
        if (c.moves().length === 0) {
          setState({ fen, lines: [], depth: 0, nps: 0, done: true });
          return;
        }
      } catch {
        return;
      }
      try {
        const r = await eng.analyze(fen, {
          depth: 45,
          maxMs: 60000,
          multipv,
          signal: ac.signal,
          onInfo: (lines, depth) => !cancelled && setState({ fen, lines, depth, nps: eng.lastNps, done: false }),
        });
        if (!cancelled) setState({ fen, lines: r.lines, depth: r.depth, nps: eng.lastNps, done: true });
      } catch {
        /* engine crashed or was aborted — leave the last known lines on screen */
      }
    })();
    return () => {
      cancelled = true;
      ac.abort();
    };
  }, [fen, enabled, multipv, loadEngine]);
  return state.fen === fen ? state : { fen, lines: [] as EngineLine[], depth: 0, nps: 0, done: false };
}

function useHuman(fen: string, selfElo: number, oppoElo: number, enabled: boolean, historyFens: string[], modelId: MaiaModelId) {
  const status = useApp((s) => s.maiaStatus);
  const [res, setRes] = useState<{ key: string; preds: MaiaPrediction[] } | null>(null);
  const historyKey = historyFens.map((f) => f.split(" ").slice(0, 4).join(" ")).join(";");
  const key = `${modelId}|${fen}|${selfElo}|${oppoElo}|${historyKey}`;
  useEffect(() => {
    if (!enabled || status !== "ready" || maia.loadedModelId !== modelId) return;
    let c = false;
    maia
      .predict(fen, [selfElo, ...SPREAD], oppoElo, historyFens, modelId)
      .then((preds) => !c && setRes({ key, preds }))
      .catch(() => undefined);
    return () => {
      c = true;
    };
    // historyFens is an array literal rebuilt each render; `key`/`historyKey` capture its content.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen, selfElo, oppoElo, enabled, status, modelId, historyKey, key]);
  return res?.key === key ? res.preds : null;
}

/* ───────────────────── small pieces ───────────────────── */

function EvalBar({ wp, label, flipped }: { wp: number; label: string; flipped: boolean }) {
  const whiteOnBottom = !flipped;
  const whiteLeads = wp >= 50;
  // put the label inside whichever colour is ahead
  const atBottom = whiteLeads === whiteOnBottom;
  return (
    <div className="relative w-7 shrink-0 overflow-hidden rounded-md bg-ink-950 ring-1 ring-black/50">
      <div className={cn("absolute inset-x-0 bg-gradient-to-b from-slate-100 to-slate-300 transition-all duration-500", whiteOnBottom ? "bottom-0" : "top-0")} style={{ height: `${wp}%` }} />
      <span className={cn("mono absolute inset-x-0 text-center text-[9px] font-bold tracking-tighter", atBottom ? "bottom-1" : "top-1", whiteLeads ? "text-ink-950" : "text-white")}>
        {label}
      </span>
    </div>
  );
}

function PlayerStrip({ name, rating, color, clock, acc, active, turnNow }: { name: string; rating: number; color: "w" | "b"; clock?: number; acc?: number; active?: boolean; turnNow?: boolean }) {
  return (
    <div className={cn("flex items-center gap-2.5 rounded-lg px-3 py-1.5", active ? "bg-ink-700/70 ring-1 ring-engine/30" : "bg-ink-800/60")}>
      <span className={cn("h-3.5 w-3.5 rounded-sm ring-1 ring-black/40", color === "w" ? "bg-slate-100" : "bg-slate-800 ring-slate-500")} />
      <span className="truncate text-sm font-semibold">{name}</span>
      <span className="mono text-xs text-ink-300">{rating}</span>
      {acc !== undefined && <Chip color="#2dd4bf">{acc.toFixed(1)}%</Chip>}
      <span className="flex-1" />
      {turnNow && <span className="h-1.5 w-1.5 rounded-full bg-engine pulse-bar" />}
      {clock !== undefined && <span className="mono rounded bg-ink-900/70 px-2 py-0.5 text-sm text-ink-50">{fmtClock(clock)}</span>}
    </div>
  );
}

function explain(m: MoveReview, rating: number): string {
  const human = m.maiaP !== undefined ? `${(m.maiaP * 100).toFixed(m.maiaP < 0.1 ? 1 : 0)}% of ${rating}-rated players choose this move` : "";
  const best = m.best && !m.isBest ? ` The engine preferred ${m.best.san}.` : "";
  switch (m.cls) {
    case "brilliant":
      return `A sound sacrifice that the engine confirms.${human ? ` Only ${human} — a genuinely hard idea.` : ""}`;
    case "great":
      return `The critical move — alternatives lose ${m.gapToSecond?.toFixed(0)}% win chance.${human ? ` ${human[0].toUpperCase() + human.slice(1)}.` : ""}`;
    case "best":
      return m.maiaRank === 0 ? "The engine's top choice — and also what a human of your level would play." : m.rareFind ? `Engine-best and hard to find: ${human}.` : "The engine's top choice.";
    case "excellent":
    case "good":
      return `Keeps the position balanced (−${m.loss.toFixed(1)}% win chance).${best}`;
    default: {
      const nature = m.natural ? " This is a common human error — a pattern worth studying." : m.lapse ? " That's out of character — likely a lapse in concentration or time pressure." : "";
      const kind =
        m.kind === "hung" ? " It leaves material hanging." : m.kind === "allowed-mate" ? " It allows a mating attack." : m.kind === "missed-mate" ? " It misses a forced mate." : m.kind === "missed-tactic" ? " It misses a tactic." : m.kind === "threw-win" ? " It throws away a winning position." : "";
      return `Drops ${m.loss.toFixed(0)}% win chance (${m.wpBefore.toFixed(0)}% → ${m.wpAfter.toFixed(0)}%).${best}${kind}${human ? ` ${human[0].toUpperCase() + human.slice(1)}.` : ""}${nature}`;
    }
  }
}

function MoveCard({ m, rating, onShowBest }: { m: MoveReview; rating: number; onShowBest: () => void }) {
  const c = CLS[m.cls];
  const moveNo = `${Math.floor(m.ply / 2) + 1}${m.color === "w" ? "." : "…"}`;
  return (
    <div className="card fade-up p-3.5" style={{ borderColor: c.color + "55" }}>
      <div className="flex items-center gap-2.5">
        <ClsBadge cls={m.cls} size={26} />
        <div className="min-w-0">
          <div className="flex items-baseline gap-2">
            <span className="mono text-base font-semibold">
              {moveNo} {m.san}
            </span>
            <span className="text-sm font-semibold" style={{ color: c.color }}>
              {c.label}
            </span>
          </div>
        </div>
        <span className="flex-1" />
        <div className="flex flex-wrap justify-end gap-1">
          {m.natural && <Chip color="#a78bfa" title="≥12% of players at this rating make this error">common error</Chip>}
          {m.lapse && <Chip color="#fb923c" title="<3% of players at this rating would play this">lapse</Chip>}
          {m.rareFind && <Chip color="#2dd4bf" title="Engine-best, but <10% of humans find it">hard find</Chip>}
          {m.trap && <Chip color="#a78bfa" title="Leaves the opponent in a position where ≥30% of humans err">trap</Chip>}
          {m.missed && <Chip color="#facc15">missed chance</Chip>}
          {m.sacrifice && m.cls !== "brilliant" && <Chip color="#60a5fa">sacrifice</Chip>}
        </div>
      </div>
      <p className="mt-2 text-[13px] leading-relaxed text-ink-100">{explain(m, rating)}</p>
      <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-ink-300">
        {m.surprise !== undefined && (
          <span>
            Human surprise <b className="mono text-human">{m.surprise.toFixed(1)} bits</b>
          </span>
        )}
        {m.difficulty !== undefined && (
          <span title="Expected win-chance loss for a player of this rating in this position">
            Difficulty <b className="mono text-ink-50">{m.difficulty.toFixed(1)}</b>
          </span>
        )}
        {m.blunderProb !== undefined && (
          <span>
            Blunder risk <b className="mono text-ink-50">{(m.blunderProb * 100).toFixed(0)}%</b>
          </span>
        )}
        {m.timeSpent !== undefined && (
          <span>
            Time <b className="mono text-ink-50">{m.timeSpent.toFixed(1)}s</b>
          </span>
        )}
        {m.best && !m.isBest && (
          <button onClick={onShowBest} className="cursor-pointer text-engine hover:underline">
            Show {m.best.san}
          </button>
        )}
      </div>
    </div>
  );
}

function PvText({ fen, line, onPlay }: { fen: string; line: EngineLine; onPlay: (ucis: string[], upTo: number) => void }) {
  const sans = useMemo(() => pvToSan(fen, line.pv, 9), [fen, line.pv]);
  const parts = fen.split(" ");
  let moveNo = parseInt(parts[5] ?? "1") || 1;
  let white = parts[1] !== "b";
  const els = sans.map((s, i) => {
    const label = white ? `${moveNo}.` : i === 0 ? `${moveNo}…` : "";
    if (!white) moveNo++;
    white = !white;
    return (
      <button key={i} onClick={() => onPlay(line.pv, i + 1)} className="mr-1.5 cursor-pointer rounded px-0.5 hover:bg-ink-500">
        {label && <span className="text-ink-300">{label}</span>}
        {s}
      </button>
    );
  });
  return <div className="mono min-w-0 flex-1 truncate text-xs text-ink-100">{els}</div>;
}

function LinesPanel({ fen, lines, source, depth, nps, running, onPlay }: { fen: string; lines: EngineLine[]; source: string; depth: number; nps: number; running: boolean; onPlay: (u: string[], k: number) => void }) {
  const stm = fen.split(" ")[1] === "b" ? -1 : 1;
  return (
    <div className="card p-4">
      <SectionTitle
        icon="cpu"
        right={
          <span className="flex items-center gap-2 text-[11px] text-ink-300">
            {running && <Spinner size={11} className="text-engine" />}
            {source} · d{depth}
            {nps > 0 && <span className="mono">{Math.round(nps / 1000)}k n/s</span>}
          </span>
        }
      >
        <span className="text-engine">Engine</span>
      </SectionTitle>
      {!lines.length ? (
        <div className="space-y-1.5">
          {[0, 1, 2].map((i) => (
            <div key={i} className="shimmer h-7 rounded-md" />
          ))}
        </div>
      ) : (
        <div className="space-y-1">
          {lines.map((l, i) => {
            const cp = l.cp === null ? null : l.cp * stm;
            const mate = l.mate === null ? null : l.mate * stm;
            const val = mate !== null ? mate : cp ?? 0;
            return (
              <div key={i} className="flex items-center gap-2 rounded-md bg-ink-850/70 px-2 py-1">
                <span className={cn("mono w-14 shrink-0 rounded px-1.5 py-0.5 text-center text-xs font-semibold", val >= 0 ? "bg-slate-100 text-ink-950" : "bg-ink-950 text-white ring-1 ring-ink-500")}>{fmtEval(cp, mate)}</span>
                <PvText fen={fen} line={l} onPlay={onPlay} />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function HumanLens({
  fen,
  preds,
  selfElo,
  lines,
  extra,
  playedUci,
  bestUci,
  status,
  onMove,
  onLoad,
  progress,
  labElo,
  setLabElo,
  modelSizeMB,
}: {
  fen: string;
  preds: MaiaPrediction[] | null;
  selfElo: number;
  lines: EngineLine[];
  extra?: Record<string, number>;
  playedUci?: string;
  bestUci?: string;
  status: string;
  onMove: (uci: string) => void;
  onLoad: () => void;
  progress: number;
  labElo?: number;
  setLabElo?: (n: number) => void;
  modelSizeMB: number;
}) {
  const stm = fen.split(" ")[1] === "b" ? -1 : 1;
  if (status !== "ready") {
    return (
      <div className="card p-4">
        <SectionTitle icon="user">
          <span className="text-human">Human lens · Maia-3</span>
        </SectionTitle>
        <p className="text-[13px] leading-relaxed text-ink-200">
          Maia is a neural network trained on millions of human games. It predicts what a player of a given rating would actually play — and which mistakes they make — so you can see <i>why</i> moves are hard.
        </p>
        <div className="mt-3">
          {status === "downloading" || status === "loading" ? (
            <div>
              <ProgressBar value={progress} color="#a78bfa" />
              <p className="mt-1.5 text-[11px] text-ink-300">{status === "downloading" ? `Downloading ${modelSizeMB} MB model… ${(progress * 100).toFixed(0)}%` : "Starting neural runtime…"}</p>
            </div>
          ) : (
            <Button variant="human" onClick={onLoad}>
              <Icon name="download" /> {status === "error" ? "Retry" : `Load Maia-3 (${modelSizeMB} MB, cached)`}
            </Button>
          )}
        </div>
      </div>
    );
  }
  if (!preds) {
    return (
      <div className="card p-4">
        <SectionTitle icon="user">
          <span className="text-human">Human lens</span>
        </SectionTitle>
        <div className="shimmer h-24 rounded-md" />
      </div>
    );
  }
  const main = preds[0];
  const cols = [{ label: "At " + selfElo, p: preds[0] }, ...SPREAD.map((e, i) => ({ label: String(e), p: preds[i + 1] }))];
  const uciSet: string[] = [];
  for (const m of main.moves.slice(0, 5)) uciSet.push(m.uci);
  for (const l of lines.slice(0, 2)) if (!uciSet.includes(l.uci)) uciSet.push(l.uci);
  if (playedUci && !uciSet.includes(playedUci)) uciSet.push(playedUci);
  const prob = (p: MaiaPrediction, uci: string) => p.moves.find((m) => m.uci === uci)?.p ?? 0;
  const evalOf = (uci: string) => {
    const l = lines.find((x) => x.uci === uci);
    if (l) return fmtEval(l.cp === null ? null : l.cp * stm, l.mate === null ? null : l.mate * stm);
    const e = extra?.[uci];
    return e !== undefined ? `~${e.toFixed(0)}%` : "";
  };
  const humanWhite = stm === 1 ? main.winStm : 100 - main.winStm;
  return (
    <div className="card p-4">
      <SectionTitle
        icon="user"
        right={
          <span className="text-[11px] text-ink-300" title="Maia's expectation, from the move-maker's perspective">
            Human win chance <b className="mono text-human">{main.winStm.toFixed(0)}%</b> <span className="text-ink-400">(white {humanWhite.toFixed(0)}%)</span>
          </span>
        }
      >
        <span className="text-human">Human lens · Maia-3</span>
      </SectionTitle>
      {labElo !== undefined && setLabElo && (
        <div className="mb-2 flex items-center gap-3 text-xs text-ink-200">
          Rating
          <input type="range" min={600} max={2600} step={50} value={labElo} onChange={(e) => setLabElo(Number(e.target.value))} className="flex-1" />
          <span className="mono w-10 text-right text-human">{labElo}</span>
        </div>
      )}
      <div className="grid grid-cols-[minmax(0,1.25fr)_42px_repeat(5,minmax(0,1fr))] items-center gap-x-1 gap-y-1 text-[11px]">
        <span className="text-ink-300">Move</span>
        <span className="text-right text-ink-300">Eval</span>
        {cols.map((c, i) => (
          <span key={i} className={cn("text-center", i === 0 ? "font-semibold text-human" : "text-ink-300")}>
            {c.label}
          </span>
        ))}
        {uciSet.map((uci) => {
          const san = sanFromUci(fen, uci);
          const isBest = uci === (bestUci ?? lines[0]?.uci);
          const isPlayed = uci === playedUci;
          return (
            <div key={uci} className="contents">
              <button onClick={() => onMove(uci)} className="mono flex cursor-pointer items-center gap-1 truncate rounded px-1 py-0.5 text-left text-xs font-medium text-ink-50 hover:bg-ink-600">
                {isBest && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-engine" title="engine best" />}
                {isPlayed && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-played" title="played" />}
                {san}
              </button>
              <span className="mono text-right text-[10px] text-ink-200">{evalOf(uci)}</span>
              {cols.map((c, i) => {
                const p = prob(c.p, uci);
                return (
                  <div key={i} className="relative h-5 overflow-hidden rounded bg-ink-850">
                    <div className="absolute inset-y-0 left-0 rounded" style={{ width: `${Math.min(100, p * 100)}%`, background: i === 0 ? "rgba(167,139,250,.85)" : "rgba(167,139,250,.45)" }} />
                    <span className="mono absolute inset-0 flex items-center justify-center text-[10px] font-medium text-white mix-blend-normal">{p >= 0.005 ? (p * 100).toFixed(p < 0.1 ? 1 : 0) : "·"}</span>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-[11px] leading-snug text-ink-300">Share of players at each rating who pick the move. Where engine-best (<span className="text-engine">●</span>) has a low share at your level, it's a hard find.</p>
    </div>
  );
}

function MoveList({ game, review, ply, onSelect }: { game: ParsedGame; review: Review | null; ply: number; onSelect: (p: number) => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest" });
  }, [ply]);
  const rows: number[] = [];
  for (let i = 0; i < game.moves.length; i += 2) rows.push(i);
  const cell = (i: number) => {
    const mv = game.moves[i];
    if (!mv) return <div />;
    const r = review?.moves[i];
    const active = ply === i + 1;
    return (
      <button ref={active ? ref : undefined} onClick={() => onSelect(i + 1)} className={cn("flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-left transition", active ? "bg-engine/20 ring-1 ring-engine/50" : "hover:bg-ink-600")}>
        <span className="mono text-[13px] font-medium">{mv.san}</span>
        {r && r.cls !== "good" && r.cls !== "excellent" && <ClsBadge cls={r.cls} size={14} />}
        <span className="flex-1" />
        {r?.timeSpent !== undefined && <span className="mono text-[10px] text-ink-300">{r.timeSpent < 10 ? r.timeSpent.toFixed(1) : Math.round(r.timeSpent)}s</span>}
      </button>
    );
  };
  return (
    <div className="card max-h-[520px] overflow-y-auto p-2">
      <div className="grid grid-cols-[28px_1fr_1fr] items-center gap-x-1 gap-y-0.5">
        {rows.map((i) => (
          <div key={i} className="contents">
            <span className="mono text-center text-[11px] text-ink-400">{i / 2 + 1}</span>
            {cell(i)}
            {cell(i + 1)}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ───────────────────── main view ───────────────────── */

export function ReviewView({ lab }: { lab?: boolean }) {
  const { selectedId, metaById, analyses, username, settings, queue, analyze, cancelQueue, maiaStatus, maiaProgress, loadMaia, initialPly, selectGame, addPgn, addStudy, labFen, setLabFen, setSettingsOpen, engineStates } = useApp(
    useShallow((s) => ({
      selectedId: s.selectedId,
      metaById: s.metaById,
      analyses: s.analyses,
      username: s.username,
      settings: s.settings,
      queue: s.queue,
      analyze: s.analyze,
      cancelQueue: s.cancelQueue,
      maiaStatus: s.maiaStatus,
      maiaProgress: s.maiaProgress,
      loadMaia: s.loadMaia,
      initialPly: s.initialPly,
      selectGame: s.selectGame,
      addPgn: s.addPgn,
      addStudy: s.addStudy,
      labFen: s.labFen,
      setLabFen: s.setLabFen,
      setSettingsOpen: s.setSettingsOpen,
      engineStates: s.engineStates,
    })),
  );
  const meta = !lab && selectedId ? metaById[selectedId] : null;
  const [importText, setImportText] = useState("");
  const [importErr, setImportErr] = useState("");

  const game = useMemo<ParsedGame | null>(() => (meta ? parseGame(meta) : lab ? labGame(labFen) : null), [meta, lab, labFen]);
  const analysis = meta ? analyses[meta.id] : undefined;
  const review = useMemo(() => (game && analysis && analysis.positions.length === game.moves.length + 1 ? buildReview(game, analysis) : null), [game, analysis]);

  const [ply, setPly] = useState(0);
  const [branch, setBranch] = useState<Branch | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [tab, setTab] = useState<"analysis" | "moves" | "report">("analysis");
  const [liveOn, setLiveOn] = useState(false);
  const [arrowOpts, setArrowOpts] = useState({ engine: true, human: true, better: true });
  const [labElo, setLabElo] = useState(1500);
  const [studySaved, setStudySaved] = useState(false);

  const myColor = meta ? userColor(meta, username) : null;
  useEffect(() => {
    setBranch(null);
    setPly(initialPly !== null && game ? Math.min(initialPly, game.moves.length) : 0);
    setFlipped(myColor === "b");
    setTab("analysis");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta?.id, lab, labFen]);

  // auto-load the chosen engine (+ Maia if the model is already cached)
  const loadEngine = useApp((s) => s.loadEngine);
  useEffect(() => {
    loadEngine().catch(() => undefined);
  }, [loadEngine, settings.engineId]);

  const n = game?.moves.length ?? 0;
  const curFen = branch ? branch.fens[branch.idx - 1] : (game?.fens[ply] ?? START);
  useEffect(() => { setStudySaved(false); }, [curFen]);
  const stored: PositionEval | null = !branch && analysis ? (analysis.positions[ply] ?? null) : null;
  const batchBusy = queue.running;
  // Live search runs only on the Lab, inside a variation, or when explicitly asked —
  // opening an unanalyzed game no longer silently kicks off a 60-second engine search.
  const liveActive = !batchBusy && (lab || !!branch || liveOn);
  const mpv = lab || branch || liveOn ? 4 : 3;
  const live = useLiveEngine(curFen, liveActive, mpv);
  const useLiveLines = liveActive && live.lines.length > 0;
  const storedLines = useMemo(() => stored?.lines ?? [], [stored]);
  const lines: EngineLine[] = useLiveLines ? live.lines : storedLines;
  const lineDepth = useLiveLines ? live.depth : (analysis?.depth ?? 0);

  const moveReview = !branch && review && ply > 0 ? review.moves[ply - 1] : null;
  const stm = curFen.split(" ")[1] === "b" ? "b" : "w";
  const selfElo = lab ? labElo : stm === "w" ? (game?.meta.white.rating ?? 1500) : (game?.meta.black.rating ?? 1500);
  const oppoElo = lab ? labElo : stm === "w" ? (game?.meta.black.rating ?? 1500) : (game?.meta.white.rating ?? 1500);
  const humanHistory = branch ? [...(game?.fens.slice(0, branch.fromPly + 1) ?? []), ...branch.fens.slice(0, branch.idx)] : (game?.fens.slice(0, ply + 1) ?? [curFen]);
  const preds = useHuman(curFen, selfElo, oppoElo, true, humanHistory, settings.maiaModelId);

  // evaluation shown on the bar
  const evalNow = useMemo(() => {
    if (useLiveLines && lines[0]) {
      const s = stm === "w" ? 1 : -1;
      return { wp: stm === "w" ? lines[0].wp : 100 - lines[0].wp, label: fmtEval(lines[0].cp === null ? null : lines[0].cp * s, lines[0].mate === null ? null : lines[0].mate * s) };
    }
    if (stored) {
      const e = posEvalWhite(stored);
      return { wp: e.wp, label: fmtEval(e.cp, e.mate) };
    }
    return { wp: 50, label: "–" };
  }, [useLiveLines, lines, stm, stored]);

  /* navigation */
  const go = useCallback(
    (kind: "prev" | "next" | "first" | "last") => {
      if (branch) {
        if (kind === "prev") {
          if (branch.idx <= 1) setBranch(null);
          else setBranch({ ...branch, idx: branch.idx - 1 });
        }
        else if (kind === "next") setBranch({ ...branch, idx: Math.min(branch.ucis.length, branch.idx + 1) });
        else if (kind === "first") setBranch(null);
        else setBranch({ ...branch, idx: branch.ucis.length });
        return;
      }
      setPly((p) => (kind === "prev" ? Math.max(0, p - 1) : kind === "next" ? Math.min(n, p + 1) : kind === "first" ? 0 : n));
    },
    [branch, n],
  );

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA") return;
      if (useApp.getState().settingsOpen) return; // let the settings modal keep the keyboard
      if (e.key === "ArrowLeft") go("prev");
      else if (e.key === "ArrowRight") go("next");
      else if (e.key === "ArrowUp") go("first");
      else if (e.key === "ArrowDown") go("last");
      else if (e.key === "f") setFlipped((f) => !f);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [go]);

  const playUcis = useCallback(
    (ucis: string[], upTo: number) => {
      const c = new Chess(curFen);
      const sans: string[] = [], fens: string[] = [], used: string[] = [];
      try {
        for (const u of ucis.slice(0, upTo)) {
          const mv = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
          sans.push(mv.san);
          used.push(u);
          fens.push(c.fen());
        }
      } catch {
        /* stop */
      }
      if (!used.length) return;
      if (branch) {
        const keep = branch.idx;
        setBranch({ ...branch, ucis: [...branch.ucis.slice(0, keep), ...used], sans: [...branch.sans.slice(0, keep), ...sans], fens: [...branch.fens.slice(0, keep), ...fens], idx: keep + used.length });
      } else setBranch({ fromPly: ply, ucis: used, sans, fens, idx: used.length });
    },
    [curFen, branch, ply],
  );

  const onBoardMove = (from: string, to: string, promo?: string) => {
    const uci = from + to + (promo ?? "");
    if (!branch && game?.moves[ply]?.uci === uci) {
      setPly(ply + 1);
      return;
    }
    playUcis([uci], 1);
  };

  /* arrows */
  const arrows: Arrow[] = [];
  if (arrowOpts.better && moveReview && !moveReview.isBest && moveReview.loss >= 5 && moveReview.best) arrows.push({ from: moveReview.best.uci.slice(0, 2), to: moveReview.best.uci.slice(2, 4), color: "#4ade80", width: 0.9, opacity: 0.9 });
  if (arrowOpts.engine && lines[0]) arrows.push({ from: lines[0].uci.slice(0, 2), to: lines[0].uci.slice(2, 4), color: "#2dd4bf", width: 0.8, opacity: 0.8 });
  if (arrowOpts.human && preds) {
    preds[0].moves.slice(0, 2).forEach((m, i) => {
      if (m.p < 0.08) return;
      arrows.push({ from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), color: "#a78bfa", width: Math.min(1, 0.25 + m.p * 1.1), opacity: i === 0 ? 0.85 : 0.6 });
    });
  }
  const lastMove = branch ? { from: branch.ucis[branch.idx - 1].slice(0, 2), to: branch.ucis[branch.idx - 1].slice(2, 4) } : ply > 0 && game ? { from: game.moves[ply - 1].from, to: game.moves[ply - 1].to } : null;
  const badge = moveReview && lastMove ? { square: lastMove.to, color: CLS[moveReview.cls].color, label: CLS[moveReview.cls].sym } : null;

  /* clocks */
  const base = meta ? Number(meta.timeControl.split("+")[0]) || undefined : undefined;
  const clockOf = (c: "w" | "b") => {
    if (!game || branch) return undefined;
    const ms = game.moves.slice(0, ply).filter((m) => m.color === c && m.clock !== undefined);
    return ms.length ? ms[ms.length - 1].clock : ply === 0 || ms.length === 0 ? base : undefined;
  };

  const w = game?.meta.white, b = game?.meta.black;
  const top = flipped ? w : b, bottom = flipped ? b : w;
  const topC: "w" | "b" = flipped ? "w" : "b", botC: "w" | "b" = flipped ? "b" : "w";
  const acc = (c: "w" | "b") => (review ? (c === "w" ? review.w.accuracy : review.b.accuracy) : undefined);

  const engineName = ENGINE_SPECS.find((e) => e.id === settings.engineId)?.name ?? "Stockfish";
  const thisRunning = queue.running && selectedId && queue.ids[queue.index] === selectedId;
  const engState = engineStates[settings.engineId];

  const doImport = () => {
    const t = importText.trim();
    setImportErr("");
    if (!t) return;
    if (/^[rnbqkpRNBQKP1-8]+(\/[rnbqkpRNBQKP1-8]+){7}\s+[wb]/.test(t)) {
      try {
        new Chess(t);
        setLabFen(t);
        setImportText("");
      } catch {
        setImportErr("That FEN isn't valid.");
      }
      return;
    }
    const id = addPgn(t);
    if (!id) setImportErr("Couldn't read that as a PGN or FEN.");
    else {
      selectGame(id);
      setImportText("");
    }
  };

  if (!game) {
    return (
      <div className="mx-auto max-w-xl p-10 text-center text-ink-200">
        <p>No game selected.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto grid w-full max-w-[1440px] gap-6 px-4 py-6 sm:px-7 lg:grid-cols-[minmax(0,1fr)_minmax(400px,460px)]">
      {/* ─────────── left: board ─────────── */}
      <div className="mx-auto w-full max-w-[min(100%,calc(100vh-250px))] min-w-0 lg:max-w-[min(100%,calc(100vh-240px))]">
        <div className="mb-2">
          <PlayerStrip name={top!.username} rating={top!.rating} color={topC} clock={clockOf(topC)} acc={acc(topC)} turnNow={stm === topC} active={stm === topC} />
        </div>
        <div className="flex gap-2">
          <EvalBar wp={evalNow.wp} label={evalNow.label} flipped={flipped} />
          <div className="min-w-0 flex-1">
            <Board fen={curFen} flipped={flipped} lastMove={lastMove} arrows={arrows} interactive onMove={onBoardMove} badge={badge} />
          </div>
        </div>
        <div className="mt-2">
          <PlayerStrip name={bottom!.username} rating={bottom!.rating} color={botC} clock={clockOf(botC)} acc={acc(botC)} turnNow={stm === botC} active={stm === botC} />
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg border border-ink-500/30 bg-ink-800/70 p-0.5">
            {([["first", "first"], ["prev", "left"], ["next", "right"], ["last", "last"]] as const).map(([k, icon]) => (
              <button key={k} onClick={() => go(k)} className="cursor-pointer rounded-md p-2 text-ink-100 hover:bg-ink-600" aria-label={k}>
                <Icon name={icon} size={17} />
              </button>
            ))}
          </div>
          <Button variant="soft" onClick={() => setFlipped((f) => !f)} title="Flip board (F)">
            <Icon name="flip" /> Flip
          </Button>
          <Button
            variant={studySaved ? "soft" : "ghost"}
            onClick={() => {
              const move = ply > 0 ? game.moves[ply - 1] : null;
              const moveLabel = move ? `${Math.ceil(ply / 2)}${ply % 2 === 1 ? "." : "…"} ${move.san}` : "Starting position";
              void addStudy({
                id: crypto.randomUUID(),
                username: username || "local",
                title: lab ? `Analysis lab · ${moveLabel}` : `${meta!.white.username} vs ${meta!.black.username} · ${moveLabel}`,
                fen: curFen,
                createdAt: Date.now(),
                gameId: !lab && !branch ? meta?.id : undefined,
                ply: !lab && !branch ? ply : undefined,
                meta: !lab && !branch ? meta ?? undefined : undefined,
              }).then(() => setStudySaved(true)).catch(() => setStudySaved(false));
            }}
            title="Save this position to your on-device study library"
          >
            <Icon name={studySaved ? "check" : "book"} size={14} /> {studySaved ? "Saved" : "Save position"}
          </Button>
          {!lab && (
            <Button variant={liveOn ? "primary" : "soft"} onClick={() => setLiveOn((v) => !v)} title="Run a live deep search on this position" disabled={batchBusy}>
              <Icon name="bolt" /> Live deep
            </Button>
          )}
          <span className="flex-1" />
          <div className="flex items-center gap-1 text-[11px]">
            {([["engine", "Engine", "#2dd4bf"], ["human", "Human", "#a78bfa"], ["better", "Better", "#4ade80"]] as const).map(([k, label, color]) => (
              <button
                key={k}
                onClick={() => setArrowOpts((o) => ({ ...o, [k]: !o[k] }))}
                className={cn("flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 transition", arrowOpts[k] ? "border-ink-400/50 bg-ink-700 text-ink-50" : "border-transparent text-ink-300 hover:text-ink-100")}
              >
                <span className="h-2 w-2 rounded-full" style={{ background: arrowOpts[k] ? color : "#434b61" }} />
                {label}
              </button>
            ))}
          </div>
        </div>
        {branch && (
          <div className="mt-2 flex items-center gap-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
            <Icon name="flask" size={14} />
            <span className="mono truncate">{branch.sans.slice(0, branch.idx).join(" ")}</span>
            <span className="flex-1" />
            <button onClick={() => setBranch(null)} className="cursor-pointer font-semibold underline-offset-2 hover:underline">
              {lab ? "Back to base position" : "Back to game"}
            </button>
          </div>
        )}
        {meta && (
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-300">
            <Chip>{meta.result}</Chip>
            <span>{prettyTermination(meta)}</span>
            <span>·</span>
            <span className="capitalize">{meta.timeClass} {meta.timeControl}</span>
            {meta.opening && (
              <>
                <span>·</span>
                <span className="text-ink-100">{meta.eco} {meta.opening}</span>
              </>
            )}
            {meta.url && (
              <a href={meta.url} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center gap-1 text-ink-200 hover:text-ink-50">
                chess.com <Icon name="external" size={11} />
              </a>
            )}
          </div>
        )}
      </div>

      {/* ─────────── right: panels ─────────── */}
      <div className="flex min-w-0 flex-col gap-4">
        {lab && (
          <div className="card p-4">
            <SectionTitle icon="paste">Import</SectionTitle>
            <div className="flex gap-2">
              <input
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && doImport()}
                placeholder="Paste a FEN or full PGN…"
                className="min-w-0 flex-1 rounded-lg border border-ink-500/40 bg-ink-850 px-3 py-2 text-sm outline-none focus:border-engine/60"
              />
              <Button variant="soft" onClick={doImport}>Load</Button>
              <Button variant="ghost" onClick={() => setLabFen(START)} title="Reset board"><Icon name="refresh" /></Button>
            </div>
            {importErr && <p className="mt-1.5 text-xs text-rose-300">{importErr}</p>}
          </div>
        )}

        {meta && (
          <div className="card p-4">
            {analysis && review ? (
              <div className="flex items-center gap-3 text-xs text-ink-200">
                <Icon name="check" className="text-good" />
                <span>
                  Analyzed with <b className="text-ink-50">{analysis.engineName}</b> · d{analysis.depth}
                  {analysis.maia ? " · Maia-3" : ""}
                </span>
                <span className="flex-1" />
                <Button variant="ghost" className="!px-2 !py-1 text-xs" disabled={batchBusy} onClick={() => analyze([meta.id], { force: true })}>
                  <Icon name="refresh" size={13} /> Re-run
                </Button>
              </div>
            ) : thisRunning ? (
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="flex items-center gap-2 text-ink-100"><Spinner size={13} className="text-engine" /> {queue.label || "Analyzing"} · {Math.round(queue.progress * (n + 1))}/{n + 1} positions</span>
                  <button onClick={cancelQueue} className="cursor-pointer text-rose-300 hover:underline">Cancel</button>
                </div>
                <ProgressBar value={queue.progress} />
              </div>
            ) : (
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1 text-xs text-ink-200">
                  <div className="font-semibold text-ink-50">Full-game review</div>
                  <div>{engineName} + Maia-3 human model · {settings.presetId}</div>
                </div>
                <Button variant="primary" disabled={batchBusy} onClick={() => analyze([meta.id], { force: true })}>
                  <Icon name="play" size={14} /> Analyze game
                </Button>
                <Button variant="ghost" onClick={() => setSettingsOpen(true)} title="Models & depth"><Icon name="sliders" /></Button>
              </div>
            )}
            {engState?.state === "loading" && !analysis && (
              <div className="mt-2">
                <ProgressBar value={engState.progress} />
                <p className="mt-1 text-[11px] text-ink-300">{engState.label} · {engineName}</p>
              </div>
            )}
            {engState?.state === "error" && <p className="mt-2 text-xs text-rose-300">Engine failed to load: {engState.error}</p>}
          </div>
        )}

        {review && (
          <div className="card p-4">
            <div className="mb-2 flex items-center justify-between text-[11px] text-ink-300">
              <span className="font-semibold uppercase tracking-[0.14em] text-ink-200">Win chance</span>
              <span className="flex items-center gap-3">
                <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-slate-200" /> Stockfish</span>
                <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 border-t-2 border-dashed border-human" /> Human (Maia)</span>
              </span>
            </div>
            <EvalGraph values={review.evalWhite} maiaValues={review.maiaWhite} current={branch ? branch.fromPly : ply} onSelect={(p) => { setBranch(null); setPly(p); }} moves={review.moves} />
          </div>
        )}

        {(game.moves.length > 0 || !!review) && (
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { id: "analysis", label: "Analysis", icon: "cpu" },
              ...(game.moves.length ? [{ id: "moves" as const, label: "Moves", icon: "list" }] : []),
              ...(review ? [{ id: "report" as const, label: "Report", icon: "chart" }] : []),
            ]}
          />
        )}

        {tab === "analysis" && (
          <div className="flex flex-col gap-3">
            {moveReview && <MoveCard m={moveReview} rating={(moveReview.color === "w" ? game.meta.white.rating : game.meta.black.rating) || 1500} onShowBest={() => moveReview.best && playUcis([moveReview.best.uci], 1)} />}
            {batchBusy && !thisRunning && !stored && (
              <div className="rounded-lg border border-ink-500/30 bg-ink-800/60 p-2.5 text-xs text-ink-200">Engine is busy with a batch analysis — live search resumes afterwards.</div>
            )}
            {!stored && !liveActive && !batchBusy && (
              <div className="rounded-lg border border-ink-500/30 bg-ink-800/60 p-2.5 text-xs text-ink-300">
                No stored engine lines for this position. Run the full-game review, or press <b className="text-ink-100">Live deep</b> for an on-demand search.
              </div>
            )}
            <LinesPanel
              fen={curFen}
              lines={lines}
              source={useLiveLines ? (live.done ? "live · done" : "live") : stored ? "stored" : liveActive ? "waiting" : "idle"}
              depth={lineDepth}
              nps={useLiveLines ? live.nps : 0}
              running={liveActive && !live.done && live.lines.length > 0}
              onPlay={playUcis}
            />
            <HumanLens
              fen={curFen}
              preds={preds}
              selfElo={selfElo}
              lines={lines}
              extra={stored?.extra}
              playedUci={!branch && game.moves[ply] ? game.moves[ply].uci : undefined}
              status={maiaStatus}
              progress={maiaProgress}
              onLoad={() => loadMaia().catch(() => undefined)}
              onMove={(u) => playUcis([u], 1)}
              labElo={lab ? labElo : undefined}
              setLabElo={lab ? setLabElo : undefined}
              modelSizeMB={MAIA_MODELS.find((m) => m.id === settings.maiaModelId)?.sizeMB ?? 46}
            />
          </div>
        )}
        {tab === "moves" && <MoveList game={game} review={review} ply={branch ? -1 : ply} onSelect={(p) => { setBranch(null); setPly(p); }} />}
        {tab === "report" && review && (
          <ReportPanel game={game} review={review} analysis={analysis!} defaultColor={myColor ?? "w"} onSeek={(p) => { setBranch(null); setPly(p); setTab("analysis"); }} />
        )}
      </div>
    </div>
  );
}
