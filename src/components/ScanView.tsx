import { useMemo, useState } from "react";
import { useApp } from "@/lib/store";
import { LEVEL_META } from "@/lib/fairplay";
import { expectedErrRate } from "@/lib/calib";
import { SCAN_PRESET, SCAN_SKIP_PLIES, type ScanFlagRef, type ScanResult } from "@/lib/eloScan";
import { ENGINE_SPECS } from "@/lib/stockfish";
import { cn } from "@/utils/cn";
import { Button, Chip, Icon, ProgressBar, SectionTitle, Spinner, fmtDate } from "./ui";

const SAMPLES = [5, 10, 20];

function EloCard({ r }: { r: ScanResult }) {
  const e = r.elo;
  const vs = e.vsRating;
  return (
    <div className="card p-4">
      <SectionTitle
        icon="target"
        right={<Chip color="#2dd4bf">{r.engineName} · d{r.depth}</Chip>}
      >
        Estimated strength
      </SectionTitle>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div>
          <div className="flex items-baseline gap-2">
            <span className="mono text-5xl font-bold leading-none text-engine">{e.elo}</span>
            <span className="mono text-lg text-ink-300">±{Math.round((e.high - e.low) / 2)}</span>
          </div>
          <div className="mono mt-1.5 text-xs text-ink-300">
            likely range {e.low}–{e.high}
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <Chip color={vs >= 40 ? "#4ade80" : vs <= -40 ? "#fb923c" : "#94a3b8"}>
            {vs >= 0 ? "+" : ""}
            {vs} vs actual {e.avgRating} — {vs >= 40 ? "plays above the number" : vs <= -40 ? "plays below the number" : "consistent with rating"}
          </Chip>
          <span className="text-[11px] text-ink-300">
            from {e.moves} moves across {e.games} recent game{e.games === 1 ? "" : "s"} · {e.accuracy.toFixed(0)}% accuracy
          </span>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { l: "Centipawn-loss signal", v: String(e.acplElo), s: `mean loss ${e.acpl.toFixed(0)} cp` },
          { l: "Error-rate signal", v: String(e.errElo), s: `${(e.errRate * 100).toFixed(1)}% serious errors` },
          { l: "Accuracy", v: `${e.accuracy.toFixed(1)}%`, s: "win-chance based" },
          { l: "Sample", v: `${e.games} g`, s: `${e.moves} moves` },
        ].map((x) => (
          <div key={x.l} className="rounded-lg bg-ink-850/70 p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-ink-300">{x.l}</div>
            <div className="mono mt-0.5 text-lg font-semibold text-ink-50">{x.v}</div>
            <div className="text-[10px] text-ink-300">{x.s}</div>
          </div>
        ))}
      </div>
      <p className="mt-2.5 text-[11px] leading-relaxed text-ink-300">
        Engine-only quick pass (depth {SCAN_PRESET.depth}, first {SCAN_SKIP_PLIES / 2} moves skipped): mean centipawn loss and serious-error rate are mapped through
        calibrated log-linear curves. It's an estimate, not a rating — treat the range as the honest answer.
      </p>
    </div>
  );
}

function FlagRow({ f, onOpen }: { f: ScanFlagRef; onOpen: () => void }) {
  return (
    <button
      onClick={onOpen}
      className="flex w-full cursor-pointer items-start gap-2.5 rounded-lg bg-ink-850/60 px-2.5 py-2 text-left transition hover:bg-ink-700/70"
    >
      <span
        className="mt-0.5 inline-flex h-5 shrink-0 items-center justify-center rounded px-1.5 text-[10px] font-bold"
        style={{ background: (f.mine ? "#2dd4bf" : "#a78bfa") + "22", color: f.mine ? "#2dd4bf" : "#a78bfa" }}
      >
        {f.mine ? "you" : "opp"}
      </span>
      <span className="mono w-14 shrink-0 text-[13px] font-semibold text-ink-50">{f.moveNo}</span>
      <span className="mono w-12 shrink-0 text-[13px] font-semibold text-ink-50">{f.san}</span>
      <span className="min-w-0 flex-1 text-xs leading-relaxed text-ink-200">
        {f.reasons.join(" · ")}
        <span className="ml-1.5 text-ink-400">vs {f.opponent}</span>
      </span>
      <span className="mono shrink-0 text-[11px]" style={{ color: f.score >= 0.7 ? "#f43f5e" : "#fbbf24" }}>
        {(f.score * 100).toFixed(0)}
      </span>
    </button>
  );
}

function FairCard({ r, onOpen }: { r: ScanResult; onOpen: (gameId: string, ply: number) => void }) {
  const [showAll, setShowAll] = useState(false);
  const fair = r.fair;
  const meta = LEVEL_META[fair.level];
  const oppMeta = r.oppFair ? LEVEL_META[r.oppFair.level] : null;
  const list = showAll ? r.flags : r.flags.slice(0, 8);
  const crit = fair.stats;
  return (
    <div className="card p-4">
      <SectionTitle
        icon="alert"
        right={
          <span className="flex items-center gap-2 text-[11px] text-ink-300">
            {fair.hasMaia ? <Chip color="#a78bfa">human model on</Chip> : <Chip>engine-only</Chip>}
            {r.oppFair && oppMeta && <Chip color={oppMeta.color}>opponents: {oppMeta.label}</Chip>}
          </span>
        }
      >
        Fair-play check
      </SectionTitle>
      <div className="flex items-center gap-3">
        <span className="inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-bold" style={{ background: meta.color + "1f", color: meta.color }}>
          <span className="h-2 w-2 rounded-full" style={{ background: meta.color }} />
          {meta.label}
        </span>
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-ink-700">
          <div className="h-full rounded-full transition-all" style={{ width: `${Math.max(3, fair.score * 100)}%`, background: meta.color }} />
        </div>
        <span className="mono w-9 text-right text-xs text-ink-300">{(fair.score * 100).toFixed(0)}</span>
      </div>
      <p className="mt-2 text-[13px] leading-relaxed text-ink-200">{meta.desc}</p>
      <div className="mt-2.5 grid grid-cols-3 gap-2">
        {[
          { l: "Critical positions", v: `${crit.criticalPerfect}/${crit.critical}`, s: "best move found" },
          { l: "Flagged moves", v: String(fair.flags.length), s: r.flags.length + " incl. opponents" },
          { l: "Serious errors", v: `${(crit.errRate * 100).toFixed(1)}%`, s: `expected ~${(expectedErrRate(fair.rating) * 100).toFixed(1)}% at ${fair.rating}` },
        ].map((x) => (
          <div key={x.l} className="rounded-lg bg-ink-850/70 p-2.5">
            <div className="text-[10px] uppercase tracking-wider text-ink-300">{x.l}</div>
            <div className="mono mt-0.5 text-lg font-semibold text-ink-50">{x.v}</div>
            <div className="text-[10px] text-ink-300">{x.s}</div>
          </div>
        ))}
      </div>
      {r.flags.length > 0 ? (
        <div className="mt-3 space-y-1.5">
          {list.map((f, i) => (
            <FlagRow key={`${f.gameId}-${f.ply}-${i}`} f={f} onOpen={() => onOpen(f.gameId, f.ply)} />
          ))}
          {r.flags.length > 8 && (
            <button onClick={() => setShowAll((v) => !v)} className="w-full cursor-pointer rounded-lg py-1.5 text-center text-xs text-ink-300 hover:text-white">
              {showAll ? "Show fewer" : `Show all ${r.flags.length} flagged moves`}
            </button>
          )}
        </div>
      ) : (
        <p className="mt-3 rounded-lg bg-ink-850/60 px-3 py-2.5 text-xs text-ink-300">
          No moves crossed the suspicion threshold{fair.hasMaia ? "" : " — turn on the human model for a stronger check"}.
        </p>
      )}
      <p className="mt-2.5 text-[11px] leading-relaxed text-ink-300">
        Heuristic only: engine-perfect play in critical positions, instant answers and (when available) moves almost no one at that rating plays. Small samples
        produce false alarms — click any flag to inspect the position.
      </p>
    </div>
  );
}

function GamesTable({ r, onOpen }: { r: ScanResult; onOpen: (gameId: string) => void }) {
  const flagCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of r.flags) m.set(f.gameId, (m.get(f.gameId) ?? 0) + 1);
    return m;
  }, [r]);
  return (
    <div className="card p-4">
      <SectionTitle icon="list">Scanned games</SectionTitle>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="text-[10px] uppercase tracking-wider text-ink-300">
            <tr>
              <th className="pb-2 font-medium">Opponent</th>
              <th className="pb-2 font-medium">Result</th>
              <th className="pb-2 font-medium">TC</th>
              <th className="pb-2 text-right font-medium">Moves</th>
              <th className="pb-2 text-right font-medium">Acc</th>
              <th className="pb-2 text-right font-medium">ACPL</th>
              <th className="pb-2 text-right font-medium">Game Elo</th>
              <th className="pb-2 text-right font-medium">Flags</th>
            </tr>
          </thead>
          <tbody>
            {r.games.map((g) => (
              <tr key={g.id} onClick={() => onOpen(g.id)} className="cursor-pointer border-t border-ink-600/50 transition hover:bg-ink-700/40">
                <td className="py-2 pr-2">
                  <div className="font-medium text-ink-50">{g.opponent}</div>
                  <div className="mono text-[10px] text-ink-400">{g.oppRating} · {fmtDate(g.endTime)}</div>
                </td>
                <td className="py-2">
                  <span
                    className="mono inline-flex h-5 w-5 items-center justify-center rounded text-[10px] font-bold"
                    style={{
                      background: (g.result === "win" ? "#4ade80" : g.result === "loss" ? "#f43f5e" : "#94a3b8") + "22",
                      color: g.result === "win" ? "#4ade80" : g.result === "loss" ? "#f43f5e" : "#94a3b8",
                    }}
                  >
                    {g.result === "win" ? "W" : g.result === "loss" ? "L" : "D"}
                  </span>
                </td>
                <td className="py-2 capitalize text-ink-200">{g.timeClass}</td>
                <td className="mono py-2 text-right">{g.user.moves}</td>
                <td className="mono py-2 text-right">{g.user.acc.toFixed(0)}%</td>
                <td className="mono py-2 text-right">{g.user.acpl.toFixed(0)}</td>
                <td className="mono py-2 text-right text-engine">{g.user.estElo ?? "–"}</td>
                <td className="mono py-2 text-right">
                  {flagCount.get(g.id) ? <span className="text-rose-300">{flagCount.get(g.id)}</span> : <span className="text-ink-400">0</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ScanView() {
  const { username, games, scan, scanN, scanMaia, setScanN, setScanMaia, runScan, cancelScan, settings, queue, maiaStatus, selectGame, setView, loadMoreMonths, loadingGames, archives, monthsLoaded } =
    useApp();
  const r = scan.result;
  const eng = ENGINE_SPECS.find((e) => e.id === settings.engineId)!;
  const busy = scan.running || queue.running;
  const openGame = (id: string, ply?: number) => selectGame(id, ply);

  if (!username) {
    return (
      <div className="mx-auto max-w-xl px-4 py-20 text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-engine/15 text-engine">
          <Icon name="target" size={26} />
        </div>
        <h2 className="text-xl font-bold">Load a player first</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-200">The Elo scan works over a player's recent chess.com games.</p>
        <Button variant="primary" className="mt-5" onClick={() => setView("home")}>
          <Icon name="search" size={14} /> Go to search
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-6">
      <div className="mb-5">
        <h2 className="text-2xl font-bold">Elo scan & fair play</h2>
        <p className="mt-1 text-sm text-ink-200">
          A quick engine-only pass over your latest games — between a skim and a full analysis — that estimates your strength and flags moves that don't look
          human.
        </p>
      </div>

      {/* controls */}
      <div className="card mb-4 p-4">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <div className="flex items-center gap-2 text-xs text-ink-200">
            <span className="text-ink-300">Sample</span>
            {SAMPLES.map((n) => (
              <button
                key={n}
                disabled={busy}
                onClick={() => setScanN(n)}
                className={cn(
                  "cursor-pointer rounded-full border px-3 py-1 transition disabled:opacity-40",
                  scanN === n ? "border-engine/60 bg-engine/15 text-engine" : "border-ink-400/30 text-ink-200 hover:text-white",
                )}
              >
                latest {n}
              </button>
            ))}
          </div>
          <label className={cn("flex items-center gap-2 text-xs text-ink-100", !settings.maia && "opacity-50")} title="Adds the human model to the flagging pass (Elo estimate stays engine-only)">
            <input
              type="checkbox"
              checked={scanMaia && settings.maia}
              disabled={!settings.maia || busy}
              onChange={(e) => setScanMaia(e.target.checked)}
              className="h-4 w-4 accent-violet-400"
            />
            Human-model check
            {settings.maia && scanMaia && maiaStatus !== "ready" && <span className="text-amber-400/90">(will load on run)</span>}
          </label>
          <span className="flex-1" />
          {scan.running ? (
            <Button variant="danger" onClick={cancelScan}>
              <Icon name="stop" size={14} /> Stop
            </Button>
          ) : (
            <Button variant="primary" disabled={queue.running || !games.length} onClick={runScan} title={queue.running ? "Wait for the batch to finish" : undefined}>
              <Icon name="bolt" size={14} /> {r ? "Scan again" : "Run scan"}
            </Button>
          )}
        </div>
        <div className="mt-2.5 text-[11px] text-ink-300">
          {eng.name} · depth {SCAN_PRESET.depth} · ≤{(SCAN_PRESET.maxMs / 1000).toFixed(1)}s per position · skipping the first {SCAN_SKIP_PLIES / 2} moves ·
          engine-only estimate{settings.maia && scanMaia ? " + human model for flags" : ""}
          {games.length < scanN && (
            <>
              {" · "}
              <button
                className="cursor-pointer text-engine hover:underline disabled:opacity-40"
                disabled={loadingGames || archives.length - monthsLoaded <= 0}
                onClick={() => loadMoreMonths(2)}
              >
                {loadingGames ? "loading…" : archives.length - monthsLoaded > 0 ? `load older months (${archives.length - monthsLoaded} left)` : "no older games"}
              </button>
            </>
          )}
        </div>

        {scan.running && (
          <div className="mt-3">
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="flex items-center gap-2 text-ink-100">
                <Spinner size={13} className="text-engine" />
                Game {Math.min(scan.gameIdx + 1, scan.gamesTotal)}/{scan.gamesTotal} · {scan.label}
              </span>
              <span className="mono text-ink-300">{Math.round(((scan.gameIdx + scan.posFrac) / Math.max(1, scan.gamesTotal)) * 100)}%</span>
            </div>
            <ProgressBar value={(scan.gameIdx + scan.posFrac) / Math.max(1, scan.gamesTotal)} />
          </div>
        )}
        {scan.error && <p className="mt-2 text-xs text-rose-300">{scan.error}</p>}
      </div>

      {!r && !scan.running && (
        <div className="card p-8 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-engine/15 text-engine">
            <Icon name="target" size={22} />
          </div>
          <h3 className="text-[15px] font-semibold">No scan yet</h3>
          <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-ink-200">
            Runs {scanN} recent games through a shallow engine pass in about a minute, then reports an Elo estimate with a range and any moves that look
            machine-like — in your games and your opponents'.
          </p>
          <Button variant="primary" className="mt-4" disabled={busy || !games.length} onClick={runScan}>
            <Icon name="bolt" size={14} /> Run scan
          </Button>
          {!games.length && <p className="mt-2 text-xs text-ink-400">Load some games first.</p>}
        </div>
      )}

      {r && !scan.running && (
        <div className="space-y-4 fade-up">
          <div className="grid gap-4 lg:grid-cols-2">
            <EloCard r={r} />
            <FairCard r={r} onOpen={openGame} />
          </div>
          <GamesTable r={r} onOpen={(id) => openGame(id)} />
          <div className="flex items-center justify-between rounded-xl bg-ink-850/70 px-4 py-2.5 text-[11px] text-ink-300">
            <span>
              Scanned {r.games.length} game{r.games.length === 1 ? "" : "s"} for <b className="text-ink-100">{r.username}</b> with {r.engineName} ·{" "}
              {r.humanModel ? "human model included" : "engine-only"} · {new Date(r.createdAt).toLocaleTimeString()}
            </span>
            <button className="cursor-pointer text-engine hover:underline" onClick={() => setView("profile")}>
              Open full profile →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
