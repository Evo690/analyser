import { useMemo } from "react";
import { useApp } from "@/lib/store";
import { aggregate, collect, KIND_LABEL } from "@/lib/insights";
import type { ErrorKind } from "@/lib/analysis";
import { BarRow, Fingerprint, Radar, Ring, TrendChart } from "./charts";
import { InsightCard } from "./Report";
import { Button, Chip, CLS, ClsBadge, Icon, SectionTitle } from "./ui";

function Stat({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: string }) {
  return (
    <div className="card p-3.5">
      <div className="text-[10px] uppercase tracking-wider text-ink-300">{label}</div>
      <div className="mono mt-1 text-2xl font-semibold leading-none" style={{ color }}>{value}</div>
      {sub && <div className="mt-1 text-[11px] text-ink-300">{sub}</div>}
    </div>
  );
}

export function ProfileView() {
  const { analyses, metaById, username, selectGame, setView, queue, scan } = useApp();
  const scanForUser = scan.result && scan.result.username.toLowerCase() === username.toLowerCase() ? scan.result : null;
  const items = useMemo(() => {
    const out = [];
    for (const a of Object.values(analyses)) {
      const m = metaById[a.id];
      if (!m) continue;
      const c = collect(m, a, username);
      if (c) out.push(c);
    }
    return out;
  }, [analyses, metaById, username]);
  const agg = useMemo(() => aggregate(items), [items]);

  if (!agg) {
    return (
      <div className="mx-auto max-w-xl px-4 py-20 text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-human/15 text-human">
          <Icon name="chart" size={26} />
        </div>
        <h2 className="text-xl font-bold">No analyzed games yet</h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-200">Analyze a handful of games and this page turns into your personal chess report: openings, phases, error patterns, time habits and your Maia rating fingerprint.</p>
        <Button variant="primary" className="mt-5" onClick={() => setView("games")}>
          <Icon name="play" size={14} /> Pick games to analyze
        </Button>
      </div>
    );
  }

  const per100 = (n: number) => (agg.moves ? (n / agg.moves) * 100 : 0);
  const serious = agg.counts.mistake + agg.counts.blunder;
  const kindTotal = Object.values(agg.kinds).reduce((a, b) => a + b, 0) || 1;
  const kindEntries = (Object.entries(agg.kinds) as [ErrorKind, number][]).sort((a, b) => b[1] - a[1]);
  const tactical = agg.kinds["missed-tactic"] + agg.kinds["missed-mate"] + agg.kinds.hung + agg.kinds["allowed-mate"];
  const radar = [
    { label: "Opening", value: agg.phase.opening },
    { label: "Middlegame", value: agg.phase.middlegame },
    { label: "Endgame", value: agg.phase.endgame },
    { label: "Solidity", value: Math.max(0, 100 - per100(serious) * 6) },
    { label: "Tactics", value: Math.max(0, 100 - per100(tactical) * 9) },
  ];
  const m = agg.maia;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold">{username}'s chess fingerprint</h2>
          <p className="text-sm text-ink-300">
            Aggregated from {agg.games} analyzed game{agg.games === 1 ? "" : "s"} · {agg.moves} moves{queue.running ? " · analysis running…" : ""}
          </p>
        </div>
        <Button variant="soft" onClick={() => setView("games")}>
          <Icon name="plus" size={14} /> Analyze more games
        </Button>
      </div>

      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-5">
        <div className="card flex items-center gap-3 p-3.5">
          <Ring value={agg.accuracy} size={64} />
          <div>
            <div className="text-[10px] uppercase tracking-wider text-ink-300">Accuracy</div>
            <div className="text-xs text-ink-200">{agg.avgLoss.toFixed(1)}% lost / move</div>
          </div>
        </div>
        <Stat label="Serious errors" value={per100(serious).toFixed(1)} sub="mistakes + blunders per 100 moves" color={per100(serious) > 5 ? "#fb923c" : "#4ade80"} />
        <Stat label="Brilliant + great" value={String(agg.counts.brilliant + agg.counts.great)} sub={`${agg.counts.brilliant} brilliant · ${agg.counts.great} great`} color="#22d3c5" />
        {m?.fitElo ? <Stat label="Play fingerprint" value={`${m.fitElo}${m.fitEdge ? (m.fitEdge === "low" ? "−" : "+") : ""}`} sub={`avg rating ${Math.round(m.avgRating)}`} color="#a78bfa" /> : <Stat label="Games" value={String(agg.games)} />}
        {m ? <Stat label="Human match" value={`${(m.top1 * 100).toFixed(0)}%`} sub="moves = Maia's top pick" color="#a78bfa" /> : <Stat label="Moves" value={String(agg.moves)} />}
        {scanForUser && <Stat label="Elo scan" value={String(scanForUser.elo.elo)} sub={`${scanForUser.elo.low}–${scanForUser.elo.high} · ${scanForUser.elo.games} recent games`} color="#2dd4bf" />}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <div className="card p-4">
            <SectionTitle icon="chart" right={<span className="flex items-center gap-3 text-[11px] text-ink-300"><span><span className="text-good">●</span> win</span><span><span className="text-rose-400">●</span> loss</span><span><span className="text-slate-400">●</span> draw</span></span>}>Accuracy trend</SectionTitle>
            <TrendChart data={agg.trend} onSelect={(id) => selectGame(id)} />
          </div>

          <div className="card p-4">
            <SectionTitle icon="book">Openings</SectionTitle>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-[10px] uppercase tracking-wider text-ink-300">
                  <tr>
                    <th className="pb-2 font-medium">Opening</th>
                    <th className="pb-2 font-medium">Colour</th>
                    <th className="pb-2 text-right font-medium">Games</th>
                    <th className="pb-2 pl-4 font-medium">W / D / L</th>
                    <th className="pb-2 text-right font-medium">Acc</th>
                  </tr>
                </thead>
                <tbody>
                  {agg.openings.slice(0, 8).map((o) => (
                    <tr key={o.family + o.color} className="border-t border-ink-600/50">
                      <td className="py-2 pr-2 font-medium text-ink-50">{o.family}</td>
                      <td className="py-2"><span className={`inline-block h-3 w-3 rounded-sm ring-1 ${o.color === "w" ? "bg-slate-100 ring-black/30" : "bg-slate-800 ring-slate-500"}`} /></td>
                      <td className="mono py-2 text-right">{o.games}</td>
                      <td className="py-2 pl-4">
                        <div className="flex h-2 w-32 overflow-hidden rounded-full bg-ink-700">
                          <div className="bg-good" style={{ width: `${(o.wins / o.games) * 100}%` }} />
                          <div className="bg-slate-500" style={{ width: `${(o.draws / o.games) * 100}%` }} />
                          <div className="bg-rose-500" style={{ width: `${(o.losses / o.games) * 100}%` }} />
                        </div>
                      </td>
                      <td className="mono py-2 text-right">{o.acc.toFixed(0)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="card p-4">
              <SectionTitle icon="alert">Where points leak</SectionTitle>
              <div className="space-y-2.5">
                {kindEntries.map(([k, v]) => (
                  <BarRow key={k} label={KIND_LABEL[k]} labelW="w-44" rightW="w-16" value={v} max={Math.max(1, kindEntries[0][1])} color={k === "positional" ? "#60a5fa" : k === "hung" || k === "allowed-mate" ? "#f43f5e" : "#fb923c"} right={`${v} · ${Math.round((v / kindTotal) * 100)}%`} />
                ))}
              </div>
            </div>

            <div className="card p-4">
              <SectionTitle icon="layers">Move quality (totals)</SectionTitle>
              <div className="space-y-1.5">
                {(["brilliant", "great", "best", "excellent", "good", "inaccuracy", "mistake", "blunder"] as const).map((c) => (
                  <div key={c} className="flex items-center gap-2 text-xs">
                    <ClsBadge cls={c} size={16} />
                    <span className="w-20 text-ink-100">{CLS[c].label}</span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-ink-700">
                      <div className="h-full rounded-full" style={{ width: `${(agg.counts[c] / agg.moves) * 100 * (c === "best" || c === "excellent" ? 1.2 : 3)}%`, background: CLS[c].color }} />
                    </div>
                    <span className="mono w-10 text-right">{agg.counts[c]}</span>
                    <span className="mono w-12 text-right text-ink-300">{per100(agg.counts[c]).toFixed(1)}</span>
                  </div>
                ))}
                <div className="text-right text-[10px] text-ink-400">count · per 100 moves</div>
              </div>
            </div>
          </div>
        </div>

        <div className="space-y-4">
          <div className="card p-4">
            <SectionTitle icon="target">Skill shape</SectionTitle>
            <Radar axes={radar} />
          </div>
          <div className="card p-4">
            <SectionTitle icon="sparkle">What to work on</SectionTitle>
            <div className="space-y-2">
              {agg.insights.map((i) => (
                <InsightCard key={i.id} i={i} />
              ))}
              {!agg.insights.length && <p className="text-xs text-ink-300">Analyze more games to surface patterns.</p>}
            </div>
          </div>
        </div>
      </div>

      {m && (
        <div className="card mt-4 border-human/25 p-4">
          <SectionTitle icon="user" right={<Chip color="#a78bfa">Maia-3</Chip>}>
            <span className="text-human">Human model across all games</span>
          </SectionTitle>
          <div className="grid gap-5 md:grid-cols-2">
            <div>
              {m.fit ? (
                <>
                  <div className="mb-1 flex items-baseline justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-200">Rating fingerprint</span>
                    {m.fitElo && <span className="mono text-xs text-engine">best fit ≈ {m.fitElo}</span>}
                  </div>
                  <Fingerprint fit={m.fit} rating={Math.round(m.avgRating)} fitElo={m.fitElo} />
                  <p className="text-[11px] text-ink-300">Which Maia rating best explains your actual moves. If it is above your rating you play better than the number says.</p>
                </>
              ) : (
                <p className="text-xs text-ink-300">Use the Standard or Deep preset to compute the rating fingerprint.</p>
              )}
            </div>
            <div className="space-y-2.5">
              <BarRow label="Expected loss" labelW="w-28" rightW="w-14" value={m.expectedLoss} max={Math.max(m.expectedLoss, m.avgLoss) * 1.2} color="#a78bfa" right={m.expectedLoss.toFixed(1) + "%"} />
              <BarRow label="Your loss" labelW="w-28" rightW="w-14" value={m.avgLoss} max={Math.max(m.expectedLoss, m.avgLoss) * 1.2} color={m.avgLoss <= m.expectedLoss ? "#4ade80" : "#fb923c"} right={m.avgLoss.toFixed(1) + "%"} />
              <div className="grid grid-cols-2 gap-2 pt-1 sm:grid-cols-4">
                {[
                  ["Natural errors", m.natural, "#a78bfa"],
                  ["Lapses", m.lapse, "#fb923c"],
                  ["Hard finds", m.rareFinds, "#2dd4bf"],
                  ["Traps set", m.trapsSet, "#a78bfa"],
                ].map(([l, v, c]) => (
                  <div key={l as string} className="rounded-lg bg-ink-850/70 p-2.5">
                    <div className="text-[10px] uppercase tracking-wider text-ink-300">{l}</div>
                    <div className="mono text-lg font-semibold" style={{ color: c as string }}>{v}</div>
                  </div>
                ))}
              </div>
              <p className="text-[11px] leading-relaxed text-ink-300">Expected loss is what Maia predicts a player at your rating gives up per move in <i>your</i> positions — a fairer benchmark than a flat engine score.</p>
            </div>
          </div>
        </div>
      )}

      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <div className="card p-4">
          <SectionTitle icon="clock">Splits</SectionTitle>
          <div className="space-y-2">
            {agg.byColor.w && <BarRow label="As White" labelW="w-24" rightW="w-32" value={agg.byColor.w.acc} color="#e8ebf2" right={`${agg.byColor.w.acc.toFixed(0)}% · ${(agg.byColor.w.score * 100).toFixed(0)}% score`} />}
            {agg.byColor.b && <BarRow label="As Black" labelW="w-24" rightW="w-32" value={agg.byColor.b.acc} color="#7c8aa5" right={`${agg.byColor.b.acc.toFixed(0)}% · ${(agg.byColor.b.score * 100).toFixed(0)}% score`} />}
            {agg.byTc.map((t) => (
              <BarRow key={t.tc} label={t.tc[0].toUpperCase() + t.tc.slice(1)} labelW="w-24" rightW="w-32" value={t.acc} color="#2dd4bf" right={`${t.acc.toFixed(0)}% · ${t.games}g`} />
            ))}
          </div>
        </div>
        {agg.time && (
          <div className="card p-4">
            <SectionTitle icon="clock">Clock habits</SectionTitle>
            <div className="space-y-2">
              <BarRow label="Errors in time trouble" labelW="w-40" rightW="w-12" value={agg.time.lowTimeErrorShare * 100} color="#fb923c" right={(agg.time.lowTimeErrorShare * 100).toFixed(0) + "%"} />
              <BarRow label="Snap errors (<1.2s)" labelW="w-40" rightW="w-12" value={agg.time.fastErrorShare * 100} color="#f43f5e" right={(agg.time.fastErrorShare * 100).toFixed(0) + "%"} />
            </div>
            <p className="mt-2 text-[11px] text-ink-300">Share of your {agg.time.errors} costly errors (≥10% win-chance loss) that came with the clock nearly empty or after a near-instant move.</p>
          </div>
        )}
      </div>
    </div>
  );
}
