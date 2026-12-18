import { useMemo, useState } from "react";
import { type GameAnalysis, type MoveClass, type PlayerSummary, type Review } from "@/lib/analysis";
import { parseTimeControl, type ParsedGame } from "@/lib/games";
import { fairPlayFor, LEVEL_META } from "@/lib/fairplay";
import { expectedErrRate } from "@/lib/calib";
import { gameInsights, keyMoments, KIND_LABEL, type Insight } from "@/lib/insights";
import { cn } from "@/utils/cn";
import { BarRow, Fingerprint, Ring, TimeBars } from "./charts";
import { Chip, CLS, ClsBadge, Icon, SectionTitle } from "./ui";

const ORDER: MoveClass[] = ["brilliant", "great", "best", "excellent", "good", "inaccuracy", "mistake", "blunder"];
const TONE: Record<Insight["tone"], { c: string; icon: string }> = {
  good: { c: "#4ade80", icon: "check" },
  warn: { c: "#fbbf24", icon: "alert" },
  bad: { c: "#f43f5e", icon: "alert" },
  info: { c: "#60a5fa", icon: "sparkle" },
};

export function InsightCard({ i, onClick }: { i: Insight; onClick?: () => void }) {
  const t = TONE[i.tone];
  return (
    <div onClick={onClick} className={cn("flex gap-3 rounded-lg border bg-ink-850/60 p-3", onClick && "cursor-pointer hover:bg-ink-700/60")} style={{ borderColor: t.c + "40" }}>
      <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full" style={{ background: t.c + "22", color: t.c }}>
        <Icon name={t.icon} size={13} />
      </span>
      <div className="min-w-0">
        <div className="text-[13px] font-semibold text-ink-50">{i.title}</div>
        <div className="mt-0.5 text-xs leading-relaxed text-ink-200">{i.body}</div>
      </div>
    </div>
  );
}

function Stat({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: string }) {
  return (
    <div className="rounded-lg bg-ink-850/70 p-2.5">
      <div className="text-[10px] uppercase tracking-wider text-ink-300">{label}</div>
      <div className="mono mt-0.5 text-lg font-semibold leading-tight" style={{ color }}>{value}</div>
      {sub && <div className="text-[10px] text-ink-300">{sub}</div>}
    </div>
  );
}

export function ReportPanel({ game, review, analysis, defaultColor, onSeek }: { game: ParsedGame; review: Review; analysis: GameAnalysis; defaultColor: "w" | "b"; onSeek: (ply: number) => void }) {
  const [color, setColor] = useState<"w" | "b">(defaultColor);
  const me: PlayerSummary = color === "w" ? review.w : review.b;
  const insights = useMemo(() => gameInsights(game, review, color), [game, review, color]);
  const moments = useMemo(() => keyMoments(review, undefined, 8), [review]);
  const fair = useMemo(() => {
    const { base } = parseTimeControl(game.meta.timeControl);
    return fairPlayFor(review.moves, color, {
      rating: color === "w" ? game.meta.white.rating : game.meta.black.rating,
      hasMaia: !!analysis.maia,
      useTime: base >= 180,
    });
  }, [game, review, color, analysis]);
  const fairMeta = LEVEL_META[fair.level];
  const meta = game.meta;
  const rowMax = Math.max(1, ...ORDER.map((c) => Math.max(review.w.counts[c], review.b.counts[c])));

  return (
    <div className="flex flex-col gap-3">
      {/* accuracy */}
      <div className="card p-4">
        <div className="flex items-center justify-around gap-2">
          {([["w", review.w], ["b", review.b]] as const).map(([c, s]) => (
            <button key={c} onClick={() => setColor(c)} className={cn("flex cursor-pointer flex-col items-center gap-1.5 rounded-xl px-4 py-2 transition", color === c ? "bg-ink-700/70 ring-1 ring-engine/40" : "opacity-70 hover:opacity-100")}>
              <Ring value={s.accuracy} color={c === "w" ? "#e8ebf2" : "#2dd4bf"} label="accuracy" />
              <div className="text-xs font-semibold">{s.name}</div>
              <div className="mono text-[10px] text-ink-300">{s.rating} · ACPL {s.acpl.toFixed(0)}</div>
            </button>
          ))}
        </div>
        {meta.accuracies && (
          <p className="mt-2 text-center text-[11px] text-ink-300">
            chess.com reported {meta.accuracies.white.toFixed(1)}% / {meta.accuracies.black.toFixed(1)}%
          </p>
        )}
      </div>

      {/* class table */}
      <div className="card p-3">
        <SectionTitle icon="layers">Move quality</SectionTitle>
        <div className="space-y-1">
          {ORDER.map((c) => (
            <div key={c} className="grid grid-cols-[110px_1fr_28px_28px] items-center gap-2 text-xs">
              <span className="flex items-center gap-2 text-ink-100">
                <ClsBadge cls={c} size={16} />
                {CLS[c].label}
              </span>
              <div className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-ink-700">
                <div className="h-full" style={{ width: `${(review.w.counts[c] / (rowMax * 2)) * 100}%`, background: CLS[c].color }} />
                <div className="h-full opacity-60" style={{ width: `${(review.b.counts[c] / (rowMax * 2)) * 100}%`, background: CLS[c].color }} />
              </div>
              <span className="mono text-right text-ink-50">{review.w.counts[c]}</span>
              <span className="mono text-right text-ink-300">{review.b.counts[c]}</span>
            </div>
          ))}
          <div className="grid grid-cols-[110px_1fr_28px_28px] gap-2 pt-1 text-[10px] uppercase tracking-wider text-ink-400">
            <span />
            <span />
            <span className="text-right">W</span>
            <span className="text-right">B</span>
          </div>
        </div>
      </div>

      {/* insights */}
      <div className="card p-3">
        <SectionTitle icon="sparkle" right={<Chip>{me.name}</Chip>}>Coach notes</SectionTitle>
        <div className="space-y-2">
          {insights.map((i) => (
            <InsightCard key={i.id} i={i} onClick={i.ply !== undefined ? () => onSeek(i.ply! + 1) : undefined} />
          ))}
          {!insights.length && <p className="text-xs text-ink-300">Not enough moves for insights.</p>}
        </div>
      </div>

      {/* fair play */}
      <div className="card p-3" style={{ borderColor: fairMeta.color + "44" }}>
        <SectionTitle
          icon="alert"
          right={
            <Chip color={fairMeta.color}>
              {fairMeta.label} · {(fair.score * 100).toFixed(0)}
            </Chip>
          }
        >
          Fair-play check
        </SectionTitle>
        <div className="grid grid-cols-3 gap-2">
          <Stat label="Critical found" value={`${fair.stats.criticalPerfect}/${fair.stats.critical}`} sub="engine-best when it mattered" />
          <Stat label="Flagged moves" value={String(fair.flags.length)} sub="non-human looking" color={fair.flags.length ? "#f43f5e" : undefined} />
          <Stat label="Serious errors" value={`${(fair.stats.errRate * 100).toFixed(1)}%`} sub={`expected ~${(expectedErrRate(fair.rating) * 100).toFixed(1)}% at ${fair.rating}`} />
        </div>
        {fair.flags.length > 0 ? (
          <div className="mt-2 space-y-1">
            {fair.flags.slice(0, 5).map((f) => (
              <button key={f.ply} onClick={() => onSeek(f.ply + 1)} className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg bg-ink-850/60 px-2.5 py-2 text-left hover:bg-ink-700/70">
                <span className="mono w-16 text-[13px] font-semibold">{Math.floor(f.ply / 2) + 1}{f.color === "w" ? "." : "…"} {f.san}</span>
                <span className="min-w-0 flex-1 truncate text-xs text-ink-200">{f.reasons.join(" · ")}</span>
                <span className="mono text-[11px] text-rose-300">{(f.score * 100).toFixed(0)}</span>
              </button>
            ))}
            {fair.flags.length > 5 && <p className="px-1 text-[11px] text-ink-400">+{fair.flags.length - 5} more flagged in this game.</p>}
          </div>
        ) : (
          <p className="mt-2 text-xs text-ink-300">{fairMeta.desc}</p>
        )}
        <p className="mt-2 text-[11px] leading-relaxed text-ink-300">
          Heuristic, not a verdict: engine-perfect play in critical positions, instant answers, and moves almost no one at this rating plays. Look for
          patterns across many games rather than single moments.
        </p>
      </div>

      {/* key moments */}
      {moments.length > 0 && (
        <div className="card p-3">
          <SectionTitle icon="target">Key moments</SectionTitle>
          <div className="space-y-1">
            {moments.map((m) => (
              <button key={m.ply} onClick={() => onSeek(m.ply + 1)} className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg bg-ink-850/60 px-2.5 py-2 text-left hover:bg-ink-700/70">
                <ClsBadge cls={m.cls} size={20} />
                <span className="mono w-16 text-[13px] font-semibold">{Math.floor(m.ply / 2) + 1}{m.color === "w" ? "." : "…"} {m.san}</span>
                <span className="min-w-0 flex-1 truncate text-xs text-ink-200">
                  {m.cls === "brilliant" || m.cls === "great" ? CLS[m.cls].label : `${m.wpBefore.toFixed(0)}% → ${m.wpAfter.toFixed(0)}%`}
                  {m.kind && m.loss >= 10 ? ` · ${KIND_LABEL[m.kind]}` : ""}
                </span>
                {m.best && !m.isBest && <span className="mono text-[11px] text-engine">{m.best.san}</span>}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* phases */}
      <div className="card p-3">
        <SectionTitle icon="chart" right={<Chip>{me.name}</Chip>}>Accuracy by phase</SectionTitle>
        <div className="space-y-2">
          {(["opening", "middlegame", "endgame"] as const).map((p) => (
            <BarRow key={p} label={p[0].toUpperCase() + p.slice(1)} value={me.phase[p]?.acc ?? 0} color={me.phase[p] ? "#2dd4bf" : "#2c3243"} right={me.phase[p] ? me.phase[p]!.acc.toFixed(0) + "%" : "–"} />
          ))}
        </div>
      </div>

      {/* human model */}
      {me.maia ? (
        <div className="card border-human/25 p-3">
          <SectionTitle icon="user" right={<Chip color="#a78bfa">Maia-3</Chip>}>
            <span className="text-human">Human model</span>
          </SectionTitle>
          <div className="grid grid-cols-2 gap-2">
            <Stat label="Matches human top-1" value={(me.maia.top1 * 100).toFixed(0) + "%"} sub="moves Maia ranked first" color="#a78bfa" />
            <Stat label="Matches engine" value={(me.maia.engineMatch * 100).toFixed(0) + "%"} sub="moves = Stockfish #1" color="#2dd4bf" />
            <Stat label="Expected loss / move" value={me.maia.expectedLoss.toFixed(1) + "%"} sub={`for a ${me.rating}-rated player`} />
            <Stat label="Your loss / move" value={me.avgLoss.toFixed(1) + "%"} sub={me.avgLoss < me.maia.expectedLoss ? "better than expected" : "worse than expected"} color={me.avgLoss < me.maia.expectedLoss ? "#4ade80" : "#fb923c"} />
            <Stat label="Natural errors" value={String(me.maia.natural)} sub="common at your level" />
            <Stat label="Out-of-character" value={String(me.maia.lapse)} sub="rare lapses" />
            <Stat label="Hard finds" value={String(me.maia.rareFinds)} sub="engine-best, <10% human" color="#2dd4bf" />
            <Stat label="Traps set" value={String(me.maia.trapsSet)} sub="≥30% of humans err next" color="#a78bfa" />
          </div>
          {me.maia.fit && (
            <div className="mt-3">
              <div className="mb-1 flex items-baseline justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-200">Rating fingerprint</span>
                {me.maia.fitElo && <span className="mono text-xs text-engine">best fit ≈ {me.maia.fitElo}</span>}
              </div>
              <Fingerprint fit={me.maia.fit} rating={me.rating} fitElo={me.maia.fitElo} />
              <p className="text-[11px] text-ink-300">Average log-likelihood of your moves under Maia at each rating. The peak is the rating whose habits you resemble most.</p>
            </div>
          )}
          {!me.maia.fit && <p className="mt-2 text-[11px] text-ink-300">Run a Standard or Deep analysis to unlock the rating fingerprint.</p>}
        </div>
      ) : (
        <div className="card p-3 text-xs text-ink-300">{analysis.maia ? "" : "This analysis ran without the Maia model — re-run with the human model enabled for rating-aware insights."}</div>
      )}

      {/* time */}
      {meta.timeClass !== "daily" && (
        <div className="card p-3">
          <SectionTitle icon="clock" right={<span className="text-[11px] text-ink-300">▲ White · ▼ Black</span>}>Time per move</SectionTitle>
          <TimeBars moves={review.moves} />
          {me.time && (
            <div className="mt-2 grid grid-cols-3 gap-2">
              <Stat label="Avg / move" value={me.time.avgSpent.toFixed(1) + "s"} />
              <Stat label="Low-time errors" value={`${me.time.lowTimeErrors}/${me.time.totalErrors}`} color={me.time.lowTimeErrors > 1 ? "#fb923c" : undefined} />
              <Stat label="Snap errors" value={String(me.time.fastErrors)} sub="< 1.2s" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
