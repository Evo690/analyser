import { useMemo, useState } from "react";
import { useApp } from "@/lib/store";
import { analysisSig } from "@/lib/analysis";
import { prettyTermination, resultFor, userColor, type GameMeta } from "@/lib/games";
import { collect } from "@/lib/insights";
import { ENGINE_SPECS } from "@/lib/stockfish";
import { cn } from "@/utils/cn";
import { Button, Chip, Icon, ProgressBar, Spinner, fmtDate } from "./ui";

function useAccuracyOf(meta: GameMeta) {
  const { analyses, username } = useApp();
  const a = analyses[meta.id];
  return useMemo(() => {
    if (!a) return null;
    const c = collect(meta, a, username);
    return c ? c.summary.accuracy : null;
  }, [a, meta, username]);
}

function GameRow({ g, selected, onToggle }: { g: GameMeta; selected: boolean; onToggle: () => void }) {
  const { username, selectGame, analyses } = useApp();
  const color = userColor(g, username) ?? "w";
  const me = color === "w" ? g.white : g.black;
  const opp = color === "w" ? g.black : g.white;
  const res = resultFor(g, color);
  const acc = useAccuracyOf(g);
  const done = !!analyses[g.id];
  const resColor = res === "win" ? "#4ade80" : res === "loss" ? "#f43f5e" : "#94a3b8";
  return (
    <div className="group flex items-center gap-3 rounded-xl border border-transparent bg-ink-800/50 px-3 py-2.5 transition hover:border-ink-400/40 hover:bg-ink-700/50">
      <input type="checkbox" checked={selected} onChange={onToggle} className="h-4 w-4 shrink-0 cursor-pointer accent-teal-400" />
      <button onClick={() => selectGame(g.id)} className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold" style={{ background: resColor + "22", color: resColor }}>
          {res === "win" ? "W" : res === "loss" ? "L" : "½"}
        </span>
        <span className={cn("h-3 w-3 shrink-0 rounded-sm ring-1", color === "w" ? "bg-slate-100 ring-black/30" : "bg-slate-800 ring-slate-500")} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="truncate text-sm font-semibold">{opp.username}</span>
            <span className="mono text-xs text-ink-300">{opp.rating}</span>
            <span className={cn("mono hidden text-[11px] sm:inline", me.rating >= opp.rating ? "text-ink-400" : "text-amber-400/80")} title="Your rating minus opponent's">
              you {me.rating >= opp.rating ? "+" : "−"}{Math.abs(me.rating - opp.rating)}
            </span>
          </div>
          <div className="truncate text-[11px] text-ink-300">{g.opening ?? "Unknown opening"} · {prettyTermination(g)}</div>
        </div>
        <div className="hidden shrink-0 text-right text-[11px] text-ink-300 sm:block">
          <div className="capitalize text-ink-100">{g.timeClass} <span className="mono text-ink-300">{g.timeControl}</span></div>
          <div>{fmtDate(g.endTime)}</div>
        </div>
        <div className="w-16 shrink-0 text-right">
          {acc !== null ? <Chip color="#2dd4bf">{acc.toFixed(0)}%</Chip> : done ? <Chip>done</Chip> : <span className="text-[11px] text-ink-400 opacity-0 group-hover:opacity-100">review →</span>}
        </div>
      </button>
    </div>
  );
}

const TC = ["bullet", "blitz", "rapid", "daily"] as const;

export function GamesView() {
  const { profile, stats, games, archives, monthsLoaded, loadingGames, loadMoreMonths, username, queue, analyze, cancelQueue, settings, analyses, setSettingsOpen, setView, engineStates, scan } = useApp();
  const [tcs, setTcs] = useState<Set<string>>(new Set());
  const [colorF, setColorF] = useState<"all" | "w" | "b">("all");
  const [resF, setResF] = useState<"all" | "win" | "loss" | "draw">("all");
  const [sel, setSel] = useState<Set<string>>(new Set());

  const list = useMemo(
    () =>
      games.filter((g) => {
        if (tcs.size && !tcs.has(g.timeClass)) return false;
        const c = userColor(g, username);
        if (colorF !== "all" && c !== colorF) return false;
        if (resF !== "all" && c && resultFor(g, c) !== resF) return false;
        return true;
      }),
    [games, tcs, colorF, resF, username],
  );

  const sig = analysisSig(settings);
  const nAnalyzed = Object.keys(analyses).length;
  const toggle = (id: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const remaining = archives.length - monthsLoaded;
  const eng = ENGINE_SPECS.find((e) => e.id === settings.engineId)!;
  const es = engineStates[settings.engineId];
  const pending = (ids: string[]) => ids.filter((id) => analyses[id]?.sig !== sig);

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6">
      {profile && (
        <div className="card mb-5 flex flex-wrap items-center gap-4 p-4">
          {profile.avatar ? <img src={profile.avatar} alt="" className="h-16 w-16 rounded-xl object-cover ring-1 ring-ink-400/40" /> : <div className="flex h-16 w-16 items-center justify-center rounded-xl bg-ink-600 text-2xl font-bold">{profile.username[0]?.toUpperCase()}</div>}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              {profile.title && <Chip color="#fbbf24">{profile.title}</Chip>}
              <h2 className="truncate text-xl font-bold">{profile.username}</h2>
              <a href={profile.url} target="_blank" rel="noreferrer" className="text-ink-300 hover:text-white">
                <Icon name="external" size={14} />
              </a>
            </div>
            <div className="mt-0.5 text-xs text-ink-300">
              {profile.name && <span>{profile.name} · </span>}
              {games.length} games loaded · {nAnalyzed} analyzed
            </div>
          </div>
          <div className="flex gap-2">
            {(["bullet", "blitz", "rapid"] as const).map((k) => (
              <div key={k} className="rounded-lg bg-ink-850/80 px-3 py-1.5 text-center">
                <div className="text-[10px] uppercase tracking-wider text-ink-300">{k}</div>
                <div className="mono text-base font-semibold">{stats[k] ?? "–"}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* analysis control strip */}
      <div className="card mb-4 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold">Batch analysis</div>
            <div className="text-xs text-ink-300">
              {eng.name} · <span className="capitalize">{settings.presetId}</span> · {settings.maia ? "Maia-3 on" : "Maia off"}
              {es?.state === "loading" && <span className="ml-2 text-engine">loading engine {(es.progress * 100).toFixed(0)}%</span>}
            </div>
          </div>
          {queue.running ? (
            <Button variant="danger" onClick={cancelQueue}>
              <Icon name="stop" size={14} /> Stop
            </Button>
          ) : (
            <>
              <Button variant="soft" disabled={!list.length || scan.running} onClick={() => analyze(pending(list.slice(0, 5).map((g) => g.id)))}>
                <Icon name="bolt" size={14} /> Latest 5
              </Button>
              <Button variant="soft" disabled={!list.length || scan.running} onClick={() => analyze(pending(list.slice(0, 15).map((g) => g.id)))}>
                Latest 15
              </Button>
              <Button variant="primary" disabled={!sel.size || scan.running} onClick={() => analyze(pending([...sel]))}>
                <Icon name="play" size={14} /> Analyze selected{sel.size ? ` (${sel.size})` : ""}
              </Button>
              <Button variant="human" disabled={!list.length || queue.running} onClick={() => setView("scan")} title="Quick Elo estimate + fair-play check">
                <Icon name="gauge" size={14} /> Elo scan
              </Button>
            </>
          )}
          <Button variant="ghost" onClick={() => setSettingsOpen(true)} title="Models & depth">
            <Icon name="sliders" />
          </Button>
        </div>
        {(queue.running || queue.error || queue.failed.length > 0) && (
          <div className="mt-3">
            {queue.running && (
              <>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="flex items-center gap-2 text-ink-100">
                    <Spinner size={13} className="text-engine" />
                    Game {Math.min(queue.index + 1, queue.ids.length)}/{queue.ids.length} · {queue.label}
                  </span>
                  <span className="mono text-ink-300">{Math.round(queue.progress * 100)}%</span>
                </div>
                <ProgressBar value={(queue.index + queue.progress) / queue.ids.length} />
              </>
            )}
            {queue.error && <p className="mt-2 text-xs text-rose-300">{queue.error}</p>}
            {!queue.running && queue.failed.length > 0 && <p className="mt-2 text-xs text-amber-300">{queue.failed.length} game(s) could not be analyzed.</p>}
          </div>
        )}
        {scan.running && (
          <div className="mt-3">
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="flex items-center gap-2 text-ink-100">
                <Spinner size={13} className="text-human" />
                Elo scan · game {Math.min(scan.gameIdx + 1, scan.gamesTotal)}/{scan.gamesTotal} · {scan.label}
              </span>
              <span className="mono text-ink-300">{Math.round(((scan.gameIdx + scan.posFrac) / Math.max(1, scan.gamesTotal)) * 100)}%</span>
            </div>
            <ProgressBar value={(scan.gameIdx + scan.posFrac) / Math.max(1, scan.gamesTotal)} color="#a78bfa" />
            <p className="mt-1.5 text-[11px] text-ink-300">
              <button onClick={() => setView("scan")} className="cursor-pointer text-engine hover:underline">
                Open the scan view →
              </button>
            </p>
          </div>
        )}
        {nAnalyzed > 0 && !queue.running && (
          <div className="mt-3 flex items-center justify-between rounded-lg bg-ink-850/70 px-3 py-2 text-xs text-ink-200">
            <span>{nAnalyzed} game{nAnalyzed === 1 ? "" : "s"} analyzed — see your aggregate patterns.</span>
            <Button variant="human" className="!py-1 text-xs" onClick={() => setView("profile")}>
              <Icon name="chart" size={13} /> Open profile
            </Button>
          </div>
        )}
      </div>

      {/* filters */}
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
        {TC.map((t) => (
          <button
            key={t}
            onClick={() =>
              setTcs((s) => {
                const n = new Set(s);
                if (n.has(t)) n.delete(t);
                else n.add(t);
                return n;
              })
            }
            className={cn("cursor-pointer rounded-full border px-3 py-1 capitalize transition", tcs.has(t) ? "border-engine/60 bg-engine/15 text-engine" : "border-ink-400/30 text-ink-200 hover:text-white")}
          >
            {t}
          </button>
        ))}
        <span className="mx-1 h-4 w-px bg-ink-500/50" />
        {(["all", "w", "b"] as const).map((c) => (
          <button key={c} onClick={() => setColorF(c)} className={cn("cursor-pointer rounded-full border px-3 py-1 transition", colorF === c ? "border-human/60 bg-human/15 text-human" : "border-ink-400/30 text-ink-200 hover:text-white")}>
            {c === "all" ? "Any colour" : c === "w" ? "White" : "Black"}
          </button>
        ))}
        <span className="mx-1 h-4 w-px bg-ink-500/50" />
        {(["all", "win", "loss", "draw"] as const).map((c) => (
          <button key={c} onClick={() => setResF(c)} className={cn("cursor-pointer rounded-full border px-3 py-1 capitalize transition", resF === c ? "border-played/60 bg-played/15 text-played" : "border-ink-400/30 text-ink-200 hover:text-white")}>
            {c === "all" ? "Any result" : c}
          </button>
        ))}
        <span className="flex-1" />
        <button className="cursor-pointer text-ink-300 hover:text-white" onClick={() => setSel(new Set(list.map((g) => g.id)))}>
          Select all ({list.length})
        </button>
        {sel.size > 0 && (
          <button className="cursor-pointer text-ink-300 hover:text-white" onClick={() => setSel(new Set())}>
            Clear
          </button>
        )}
      </div>

      <div className="space-y-1.5">
        {list.map((g) => (
          <GameRow key={g.id} g={g} selected={sel.has(g.id)} onToggle={() => toggle(g.id)} />
        ))}
        {!list.length && !loadingGames && <div className="card p-8 text-center text-sm text-ink-300">No games match — try loading older months or relaxing filters.</div>}
        {loadingGames && [0, 1, 2, 3].map((i) => <div key={i} className="shimmer h-14 rounded-xl" />)}
      </div>

      {remaining > 0 && (
        <div className="mt-4 text-center">
          <Button variant="soft" disabled={loadingGames} onClick={() => loadMoreMonths(2)}>
            {loadingGames ? <Spinner size={14} /> : <Icon name="download" size={14} />} Load older games ({remaining} month{remaining === 1 ? "" : "s"} left)
          </Button>
        </div>
      )}
    </div>
  );
}
