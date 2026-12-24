import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "@/lib/store";
import { useShallow } from "zustand/react/shallow";
import { estimatePerformance, type EloEstimate } from "@/lib/elo";
import { ENGINE_SPECS, type UciEngine } from "@/lib/stockfish";
import { moveAccuracy } from "@/lib/analysis";
import { maia } from "@/lib/maia";
import { parseGame, resultFor, userColor, type GameMeta, type ParsedGame } from "@/lib/games";
import { Button, Chip, Icon, ProgressBar, Spinner } from "./ui";

const QUICK = { depth: 12, maxMs: 280, multipv: 2 };

type Mode = "elo" | "fair-play";
type FlaggedMove = { id: string; opponent: string; ply: number; san: string; probability: number; engineGap: number };
type GameScan = { meta: GameMeta; opponent: string; outcome: "win" | "draw" | "loss"; opponentRating: number; accuracy: number; sampled: number };
type ScanResult = {
  engineName: string;
  estimate: EloEstimate | null;
  games: GameScan[];
  averageAccuracy: number;
  scannedMoves: number;
  flags: FlaggedMove[];
  elapsedMs: number;
};
type RunState = { mode: Mode; step: number; total: number; game: string; stage: string };

function sampleEvenly<T>(items: T[], max: number): T[] {
  if (items.length <= max) return items;
  if (max <= 1) return [items[0]];
  return Array.from({ length: max }, (_, i) => items[Math.round((i * (items.length - 1)) / (max - 1))]);
}

function RatingResult({ result }: { result: ScanResult }) {
  const estimate = result.estimate;
  return (
    <div className="mt-4 rounded-xl border border-engine/25 bg-engine/5 p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs font-semibold uppercase tracking-[0.14em] text-engine">Recent performance estimate</div>
          {estimate ? (
            <div className="mt-1 flex items-baseline gap-2">
              <span className="mono text-4xl font-semibold tracking-tight text-ink-50">{estimate.rating}</span>
              <span className="mono text-sm text-ink-300">±{estimate.uncertainty}</span>
              <span className="text-xs text-ink-300">Elo</span>
            </div>
          ) : (
            <p className="mt-2 text-sm text-ink-200">Not enough rated opponents in these games to estimate Elo.</p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Chip color="#3ecf8e">{result.games.length} games</Chip>
          <Chip>{result.scannedMoves} engine-checked moves</Chip>
          <Chip>{(result.elapsedMs / 1000).toFixed(1)}s scan</Chip>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3 border-t border-ink-500/35 pt-4 sm:grid-cols-4">
        <Metric label="Engine accuracy" value={`${result.averageAccuracy.toFixed(1)}%`} />
        {estimate && <Metric label="Weighted score" value={`${estimate.scorePct.toFixed(0)}%`} />}
        {estimate && <Metric label="Avg. opponent" value={`${Math.round(estimate.opponentRating)}`} />}
        <Metric label="Engine" value={result.engineName.replace("Stockfish ", "SF ")} />
      </div>
      <p className="mt-4 text-[11px] leading-relaxed text-ink-300">
        Elo uses your recent results against rated opponents (newer games weigh more). Stockfish checks a sample of your moves for accuracy; Maia is not used. This is a short-term form estimate, not an official rating.
      </p>
      <div className="mt-4 divide-y divide-ink-600/55 border-t border-ink-600/55">
        {result.games.map((g) => (
          <div key={g.meta.id} className="flex items-center gap-3 py-2 text-xs">
            <span className={g.outcome === "win" ? "text-good" : g.outcome === "loss" ? "text-bad" : "text-ink-300"}>{g.outcome === "win" ? "W" : g.outcome === "loss" ? "L" : "D"}</span>
            <span className="min-w-0 flex-1 truncate text-ink-100">vs {g.opponent}</span>
            <span className="mono text-ink-300">opp {g.opponentRating || "—"}</span>
            <span className="mono text-engine">{g.accuracy.toFixed(0)}%</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div><div className="text-[10px] uppercase tracking-wider text-ink-300">{label}</div><div className="mono mt-1 text-sm font-semibold text-ink-50">{value}</div></div>;
}

function FairPlayResult({ result, onOpen }: { result: ScanResult; onOpen: (id: string, ply: number) => void }) {
  const enoughData = result.scannedMoves >= 12;
  const flaggedGameCount = new Set(result.flags.map((f) => f.id)).size;
  const level = !enoughData ? "Limited sample" : result.flags.length >= 5 ? "Several unusual moves" : result.flags.length >= 2 ? "A few unusual moves" : "No strong signal";
  const tone = !enoughData ? "text-amber-300" : result.flags.length >= 2 ? "text-amber-300" : "text-good";
  return (
    <div className="mt-4 rounded-xl border border-ink-500/45 bg-ink-850/70 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-xs font-semibold uppercase tracking-[0.14em] text-human">Human-likelihood screen</div>
          <div className={`mt-1 text-lg font-semibold ${tone}`}>{level}</div>
        </div>
        <div className="flex flex-wrap gap-2"><Chip color="#a78bfa">{result.flags.length} flagged moves</Chip><Chip color="#a78bfa">{flaggedGameCount} of {result.games.length} games</Chip><Chip>{result.scannedMoves} sampled moves</Chip></div>
      </div>
      <p className="mt-3 text-xs leading-relaxed text-ink-300">Signals are moves that matched Stockfish’s clear top choice while Maia rated them very unlikely for a player at that rating. This is experimental and can never prove cheating—review the game context before drawing conclusions.</p>
      {result.flags.length > 0 ? (
        <div className="mt-4 divide-y divide-ink-600/55 border-t border-ink-600/55">
          {result.flags.slice(0, 8).map((f) => (
            <button key={`${f.id}:${f.ply}`} onClick={() => onOpen(f.id, f.ply + 1)} className="flex w-full items-center gap-3 py-2.5 text-left text-xs transition hover:text-ink-50">
              <Icon name="alert" size={14} className="text-amber-300" />
              <span className="mono w-12 shrink-0 text-ink-300">{Math.floor(f.ply / 2) + 1}{f.ply % 2 === 0 ? "." : "…"}</span>
              <span className="mono font-semibold text-ink-50">{f.san}</span>
              <span className="min-w-0 flex-1 truncate text-ink-300">vs {f.opponent}</span>
              <span className="mono text-human">{(f.probability * 100).toFixed(1)}% human</span>
              <span className="hidden text-ink-400 sm:inline">Review →</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="mt-4 rounded-lg bg-ink-800/70 px-3 py-2.5 text-xs text-ink-300">No sampled move met the screen’s high bar. That is not a guarantee of fair play.</div>
      )}
    </div>
  );
}

export function RecentTools() {
  const { games, username, settings, loadEngine, loadMoreMonths, queue, maiaStatus, selectGame } = useApp(
    useShallow((s) => ({
      games: s.games,
      username: s.username,
      settings: s.settings,
      loadEngine: s.loadEngine,
      loadMoreMonths: s.loadMoreMonths,
      queue: s.queue,
      maiaStatus: s.maiaStatus,
      selectGame: s.selectGame,
    })),
  );
  const [count, setCount] = useState(5);
  const [engineId, setEngineId] = useState(settings.engineId);
  const [runState, setRunState] = useState<RunState | null>(null);
  const [eloResult, setEloResult] = useState<ScanResult | null>(null);
  const [fairResult, setFairResult] = useState<ScanResult | null>(null);
  const [scanError, setScanError] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  const recent = useMemo(() => games
    .filter((g) => g.rated && g.result !== "*" && userColor(g, username) !== null && !!parseGame(g))
    .sort((a, b) => b.endTime - a.endTime)
    .slice(0, count), [games, username, count]);
  const engineName = ENGINE_SPECS.find((e) => e.id === engineId)?.name ?? engineId;

  const run = async (mode: Mode) => {
    if (!recent.length || runState || queue.running) return;
    const engineSpec = ENGINE_SPECS.find((e) => e.id === engineId);
    if (!engineSpec) return;
    const controller = new AbortController();
    abortRef.current = controller;
    const signal = controller.signal;
    const startedAt = performance.now();
    const fair = mode === "fair-play";
    const moveLimit = fair ? 16 : 12;
    let scanSource: GameMeta[];
    setScanError("");
    setRunState({ mode, step: 0, total: count, game: "", stage: "Loading more game archives" });
    try {
      let current = useApp.getState();
      const eligible = (items: GameMeta[]) => items.filter((g) => g.rated && g.result !== "*" && userColor(g, current.username) !== null && !!parseGame(g));
      // Guard against spinning forever: loadMoreMonths swallows fetch errors, so
      // bail out when a pass fails to advance the loaded-months cursor.
      let iterations = 0;
      let progressing = true;
      while (eligible(current.games).length < count && current.monthsLoaded < current.archives.length && !signal.aborted && progressing && iterations < 60) {
        const before = current.monthsLoaded;
        await loadMoreMonths(2);
        current = useApp.getState();
        progressing = current.monthsLoaded > before;
        iterations++;
      }
      if (signal.aborted) return;
      scanSource = eligible(current.games).sort((a, b) => b.endTime - a.endTime).slice(0, count);
    } catch (error) {
      setScanError(error instanceof Error ? error.message : String(error));
      setRunState(null);
      return;
    }
    const parsed: { meta: GameMeta; game: ParsedGame; color: "w" | "b"; moves: number[] }[] = scanSource.flatMap((meta) => {
      const color = userColor(meta, username);
      const game = parseGame(meta);
      if (!color || !game) return [];
      const ownMoves = game.moves.map((m, i) => m.color === color ? i : -1).filter((i) => i >= 0);
      return [{ meta, game, color, moves: sampleEvenly(ownMoves, moveLimit) }];
    });
    const total = parsed.reduce((sum, g) => sum + g.moves.length, 0);
    const localGames: GameScan[] = [];
    const flags: FlaggedMove[] = [];
    const accuracies: number[] = [];
    let done = 0;
    setRunState({ mode, step: 0, total, game: "Starting…", stage: fair && maiaStatus !== "ready" ? "Loading Maia human model" : "Loading Stockfish" });
    try {
      let engine: UciEngine;
      if (fair) {
        const [loaded] = await Promise.all([loadEngine(engineId), maia.load(settings.maiaModelId)]);
        engine = loaded;
      } else {
        engine = await loadEngine(engineId);
      }
      if (signal.aborted) return;
      for (const entry of parsed) {
        const opponent = entry.color === "w" ? entry.meta.black : entry.meta.white;
        const gamesPlayed: number[] = [];
        for (const moveIndex of entry.moves) {
          if (signal.aborted) return;
          const move = entry.game.moves[moveIndex];
          setRunState({ mode, step: done, total, game: `${entry.meta.white.username} vs ${entry.meta.black.username}`, stage: `Checking ${move.san}` });
          const bestSearch = await engine.analyze(move.fenBefore, { ...QUICK, signal });
          if (signal.aborted || bestSearch.aborted) return;
          const best = bestSearch.lines[0];
          if (!best) { done++; continue; }
          const playedLine = bestSearch.lines.find((line) => line.uci === move.uci) ?? (await engine.analyze(move.fenBefore, { depth: QUICK.depth, maxMs: QUICK.maxMs, multipv: 1, searchmoves: [move.uci], signal })).lines[0];
          if (signal.aborted || !playedLine) { done++; continue; }
          const loss = move.uci === best.uci ? 0 : Math.max(0, best.wp - playedLine.wp);
          accuracies.push(moveAccuracy(loss));
          gamesPlayed.push(moveAccuracy(loss));

          if (fair && best.mate === null && best.wp > 15 && best.wp < 95) {
            const second = bestSearch.lines[1];
            const engineGap = second ? best.wp - second.wp : 0;
            if (engineGap >= 4 && loss <= 1) {
              try {
                const prediction = await maia.predict(move.fenBefore, [entry.color === "w" ? entry.meta.white.rating : entry.meta.black.rating], opponent.rating, entry.game.fens.slice(0, moveIndex + 1), settings.maiaModelId);
                const humanP = prediction[0]?.moves.find((m) => m.uci === move.uci)?.p ?? 0.001;
                if (humanP <= 0.015) flags.push({ id: entry.meta.id, opponent: opponent.username, ply: moveIndex, san: move.san, probability: humanP, engineGap });
              } catch {
                /* Maia signal is optional; don't fail the engine scan if model inference fails. */
              }
            }
          }
          done++;
          setRunState({ mode, step: done, total, game: `${entry.meta.white.username} vs ${entry.meta.black.username}`, stage: `Checking ${move.san}` });
        }
        const accuracy = gamesPlayed.length ? gamesPlayed.reduce((sum, v) => sum + v, 0) / gamesPlayed.length : 0;
        const outcome = resultFor(entry.meta, entry.color);
        localGames.push({ meta: entry.meta, opponent: opponent.username, outcome, opponentRating: opponent.rating, accuracy, sampled: gamesPlayed.length });
      }
      if (signal.aborted) return;
      const eloEstimate = estimatePerformance(localGames.map((g) => ({ opponentRating: g.opponentRating, score: g.outcome === "win" ? 1 : g.outcome === "draw" ? 0.5 : 0 })));
      const finalResult: ScanResult = {
        engineName,
        estimate: eloEstimate,
        games: localGames,
        averageAccuracy: accuracies.length ? accuracies.reduce((a, b) => a + b, 0) / accuracies.length : 0,
        scannedMoves: accuracies.length,
        flags: flags.sort((a, b) => a.probability - b.probability),
        elapsedMs: performance.now() - startedAt,
      };
      if (fair) setFairResult(finalResult); else setEloResult(finalResult);
      setRunState(null);
    } catch (error) {
      if (!signal.aborted) {
        setScanError(error instanceof Error ? error.message : String(error));
        setRunState(null);
      }
    }
  };

  const cancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setRunState(null);
  };

  return (
    <section className="card mb-6 p-5 sm:p-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-engine/10 text-engine"><Icon name="sparkle" size={17} /></div>
            <div>
              <h2 className="text-base font-semibold tracking-tight">Recent-game intelligence</h2>
              <p className="text-xs text-ink-300">Scan multiple recent games for this account · Stockfish + optional Maia fair-play signals</p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-[11px] font-medium text-ink-300">Games to scan
              <select value={count} onChange={(e) => setCount(Number(e.target.value))} disabled={!!runState} className="min-w-28 rounded-lg border border-ink-500/60 bg-ink-850 px-3 py-2 text-xs text-ink-50 outline-none">
                {[5, 10, 20, 50].map((n) => <option key={n} value={n}>{n} recent</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-[11px] font-medium text-ink-300">Engine model
              <select value={engineId} onChange={(e) => setEngineId(e.target.value)} disabled={!!runState} className="min-w-48 rounded-lg border border-ink-500/60 bg-ink-850 px-3 py-2 text-xs text-ink-50 outline-none">
                {ENGINE_SPECS.map((engine) => <option key={engine.id} value={engine.id}>{engine.name} · {engine.sizeMB} MB</option>)}
              </select>
            </label>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" disabled={!recent.length || !!runState || queue.running} onClick={() => void run("elo")}>
                {runState?.mode === "elo" ? <Spinner size={14} /> : <Icon name="chart" size={14} />} Estimate Elo
              </Button>
              <Button variant="soft" disabled={!recent.length || !!runState || queue.running} onClick={() => void run("fair-play")}>
                {runState?.mode === "fair-play" ? <Spinner size={14} /> : <Icon name="alert" size={14} />} Fair-play screen
              </Button>
            </div>
          </div>
          {!recent.length && <p className="mt-3 text-xs text-amber-300">Load recent rated games first to run a scan.</p>}
          {!!recent.length && <p className="mt-2 text-[11px] text-ink-400">Scans up to {count} recent rated games for @{username}; older monthly archives are fetched as needed.</p>}
          {queue.running && <p className="mt-3 text-xs text-amber-300">Finish or stop the current batch before starting another scan.</p>}
          {scanError && <p className="mt-3 rounded-lg border border-bad/25 bg-bad/10 px-3 py-2 text-xs text-bad">Scan failed: {scanError}</p>}
          {runState && (
            <div className="mt-4 rounded-xl border border-ink-500/40 bg-ink-850/70 p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-2 text-ink-100"><Spinner size={13} className="text-engine" /> {runState.stage}{runState.game ? ` · ${runState.game}` : ""}</span>
                <div className="flex items-center gap-3">
                  <span className="mono text-ink-300">{runState.step}/{runState.total}</span>
                  <button onClick={cancel} className="cursor-pointer text-ink-300 hover:text-bad">Cancel</button>
                </div>
              </div>
              <ProgressBar value={runState.total ? runState.step / runState.total : 0} />
            </div>
          )}
          {eloResult && <RatingResult result={eloResult} />}
          {fairResult && <FairPlayResult result={fairResult} onOpen={selectGame} />}
        </div>
      </div>
    </section>
  );
}
