import { buildReview, estimateElo, FP_ELOS, type ErrorKind, type GameAnalysis, type MoveClass, type MoveReview, type Phase, type PlayerSummary, type Review } from "./analysis";
import { parseGame, parseTimeControl, resultFor, type GameMeta, type ParsedGame } from "./games";
import { fairPlayFor, LEVEL_META } from "./fairplay";

export interface Insight {
  id: string;
  tone: "good" | "warn" | "bad" | "info";
  title: string;
  body: string;
  ply?: number;
}

export const KIND_LABEL: Record<ErrorKind, string> = {
  hung: "Hung material",
  "allowed-mate": "Allowed a mating attack",
  "missed-mate": "Missed a forced mate",
  "missed-tactic": "Missed a tactic",
  "threw-win": "Threw away a winning position",
  positional: "Positional / strategic drift",
};

const KIND_ADVICE: Record<ErrorKind, string> = {
  hung: "Before each move, ask “what does this leave undefended?” — a 5-second blunder check removes most of these.",
  "allowed-mate": "King safety is leaking points. Look at every check and forcing reply before committing pieces away from your king.",
  "missed-mate": "Train short mating patterns (puzzle rush on mate-in-2/3) so forcing lines register instantly.",
  "missed-tactic": "The best move was a capture or check. Always scan checks, captures and threats for both sides first.",
  "threw-win": "Winning positions slip away. When ahead, simplify and trade pieces, don't hunt for something fancier.",
  positional: "The loss is slow rather than tactical: improve plans, pawn structure and piece activity in the middlegame.",
};

const pct = (x: number, d = 0) => (x * 100).toFixed(d) + "%";
const moveNo = (ply: number) => `${Math.floor(ply / 2) + 1}${ply % 2 === 0 ? "." : "…"}`;

/* ───────────────────────── single game ───────────────────────── */

export function keyMoments(review: Review, color?: "w" | "b", count = 6): MoveReview[] {
  return review.moves
    .filter((m) => (color ? m.color === color : true) && (m.loss >= 10 || m.cls === "brilliant" || m.cls === "great"))
    .sort((a, b) => (b.cls === "brilliant" || b.cls === "great" ? 12 : b.loss) - (a.cls === "brilliant" || a.cls === "great" ? 12 : a.loss))
    .slice(0, count)
    .sort((a, b) => a.ply - b.ply);
}

export function gameInsights(game: ParsedGame, review: Review, color: "w" | "b"): Insight[] {
  const me: PlayerSummary = color === "w" ? review.w : review.b;
  const opp: PlayerSummary = color === "w" ? review.b : review.w;
  const out: Insight[] = [];
  const mine = review.moves.filter((m) => m.color === color);
  if (!mine.length) return out;

  // fair-play heuristic (same one the quick scan uses)
  const { base } = parseTimeControl(game.meta.timeControl);
  const fair = fairPlayFor(review.moves, color, { rating: me.rating, hasMaia: !!me.maia, useTime: base >= 180 });
  if (fair.level !== "clean") {
    const meta = LEVEL_META[fair.level];
    const example = fair.flags[0];
    out.push({
      id: "fair",
      tone: fair.level === "likely" || fair.level === "suspicious" ? "bad" : "warn",
      title: `Fair play: ${meta.label.toLowerCase()}${fair.flags.length ? ` · ${fair.flags.length} flagged move${fair.flags.length === 1 ? "" : "s"}` : ""}`,
      body:
        `${meta.desc} Engine-best in ${fair.stats.criticalPerfect}/${fair.stats.critical} critical positions.` +
        (example ? ` Example: ${Math.floor(example.ply / 2) + 1}${example.color === "w" ? "." : "…"} ${example.san} — ${example.reasons[0]}.` : "") +
        " Heuristic only — check the pattern across games before concluding anything.",
    });
  }

  const diff = me.accuracy - opp.accuracy;
  out.push({
    id: "acc",
    tone: diff > 3 ? "good" : diff < -3 ? "bad" : "info",
    title: `${me.accuracy.toFixed(1)}% accuracy vs ${opp.accuracy.toFixed(1)}%`,
    body:
      diff > 3
        ? "You out-played your opponent move by move — the result should reflect that unless a single swing decided it."
        : diff < -3
          ? "Your opponent made fewer costly decisions. The turning points below show where the game was lost."
          : "An evenly matched game — small decisions and the key moments below decided it.",
  });

  const worst = [...mine].sort((a, b) => b.loss - a.loss)[0];
  if (worst && worst.loss >= 12) {
    const human = worst.maiaP !== undefined ? ` A ${me.rating}-rated player chooses ${worst.san} ${pct(worst.maiaP)} of the time.` : "";
    out.push({
      id: "turning",
      tone: "bad",
      ply: worst.ply,
      title: `Turning point: ${moveNo(worst.ply)} ${worst.san}`,
      body: `Win chance dropped from ${worst.wpBefore.toFixed(0)}% to ${worst.wpAfter.toFixed(0)}%.${worst.best ? ` The engine wanted ${worst.best.san}.` : ""}${human}`,
    });
  }

  if (me.maia) {
    const m = me.maia;
    if (m.expectedLoss > 0) {
      const better = me.avgLoss < m.expectedLoss;
      out.push({
        id: "expected",
        tone: better ? "good" : me.avgLoss > m.expectedLoss * 1.4 ? "bad" : "info",
        title: better ? "You beat the human benchmark" : "Below the human benchmark",
        body: `In these positions a typical ${me.rating}-rated player gives up ~${m.expectedLoss.toFixed(1)}% win chance per move (Maia model). You gave up ${me.avgLoss.toFixed(1)}%.`,
      });
    }
    const errs = mine.filter((x) => x.loss >= 10);
    if (errs.length) {
      out.push({
        id: "nature",
        tone: m.lapse > m.natural ? "warn" : "info",
        title: `${m.natural} natural mistake${m.natural === 1 ? "" : "s"} · ${m.lapse} out-of-character lapse${m.lapse === 1 ? "" : "s"}`,
        body: `Natural mistakes are errors that ≥12% of ${me.rating}-rated humans also make — they signal a knowledge or pattern gap worth studying. Lapses (<3%) are things you normally don't do: usually time pressure, impatience or a mouse-slip.`,
      });
    }
    if (m.rareFinds > 0)
      out.push({ id: "finds", tone: "good", title: `${m.rareFinds} hard-to-find move${m.rareFinds === 1 ? "" : "s"}`, body: `You found the engine's choice when fewer than 10% of ${me.rating}-rated players would. Those are your real strengths.` });
    if (m.trapsSet > 0)
      out.push({ id: "traps", tone: "good", title: `${m.trapsSet} practical trap${m.trapsSet === 1 ? "" : "s"} set`, body: "Sound moves that left your opponent in a position where ≥30% of humans at their level go wrong." });
    if (m.fitElo) {
      const d = m.fitElo - me.rating;
      out.push({
        id: "fit",
        tone: "info",
        title: `Played like a ~${m.fitElo}${m.fitEdge ? (m.fitEdge === "low" ? "-or-lower" : "-or-higher") : ""} player`,
        body: `Across all of your moves, the Maia rating whose habits fit yours best was ${m.fitElo} (your rating: ${me.rating}). ${m.fitEdge === "high" && d < 0 ? "That is the top of Maia's range, so it can't resolve your exact level." : Math.abs(d) > 200 ? "A single game is noisy, but that's a big gap." : "Consistent with your rating."}`,
      });
    }
  }

  const phases = (["opening", "middlegame", "endgame"] as Phase[]).filter((p) => me.phase[p] && me.phase[p]!.n >= 5);
  if (phases.length >= 2) {
    const sorted = [...phases].sort((a, b) => me.phase[a]!.acc - me.phase[b]!.acc);
    const w = sorted[0], s = sorted[sorted.length - 1];
    if (me.phase[s]!.acc - me.phase[w]!.acc >= 8)
      out.push({ id: "phase", tone: "warn", title: `Weakest phase: ${w}`, body: `${me.phase[w]!.acc.toFixed(0)}% accuracy in the ${w} compared with ${me.phase[s]!.acc.toFixed(0)}% in the ${s}.` });
  }

  const kinds = Object.entries(me.kinds).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]) as [ErrorKind, number][];
  if (kinds.length) {
    const [k, v] = kinds[0];
    out.push({ id: "kind", tone: "warn", title: `${KIND_LABEL[k]} ×${v}`, body: KIND_ADVICE[k] });
  }

  if (me.time && me.time.totalErrors > 0) {
    const t = me.time;
    if (t.lowTimeErrors >= 2 && t.lowTimeErrors / t.totalErrors >= 0.4)
      out.push({ id: "time", tone: "warn", title: "Time trouble cost you", body: `${t.lowTimeErrors} of your ${t.totalErrors} costly errors came with the clock nearly empty. Bank more time in the opening by playing known moves faster.` });
    else if (t.fastErrors >= 2)
      out.push({ id: "fast", tone: "warn", title: "Premoves & snap decisions", body: `${t.fastErrors} costly errors were played in about a second. Slow down on critical positions.` });
  }

  const missed = mine.filter((m) => m.missed).length;
  if (missed >= 2) out.push({ id: "missed", tone: "warn", title: `${missed} missed chances`, body: "Your opponent blundered and you didn't take full advantage. After an opponent error, take extra time to look for the punishing move." });
  return out;
}

/* ───────────────────────── profile aggregation ───────────────────────── */

export interface Collected {
  meta: GameMeta;
  color: "w" | "b";
  summary: PlayerSummary;
  opp: PlayerSummary;
  moves: MoveReview[];
}

const collectCache = new Map<string, Collected | null>();

export function collect(meta: GameMeta, analysis: GameAnalysis, username: string): Collected | null {
  const key = `${analysis.id}|${analysis.createdAt}|${username}`;
  if (collectCache.has(key)) return collectCache.get(key)!;
  let out: Collected | null = null;
  const u = username.toLowerCase();
  const color = meta.white.username.toLowerCase() === u ? "w" : meta.black.username.toLowerCase() === u ? "b" : null;
  const parsed = color ? parseGame(meta) : null;
  if (color && parsed && parsed.moves.length + 1 === analysis.positions.length) {
    const review = buildReview(parsed, analysis);
    out = { meta, color, summary: color === "w" ? review.w : review.b, opp: color === "w" ? review.b : review.w, moves: review.moves.filter((m) => m.color === color) };
  }
  collectCache.set(key, out);
  return out;
}

export interface OpeningStat {
  family: string;
  color: "w" | "b";
  games: number;
  wins: number;
  draws: number;
  losses: number;
  acc: number;
}

export interface ProfileAgg {
  games: number;
  moves: number;
  accuracy: number;
  avgLoss: number;
  trend: { id: string; t: number; acc: number; res: "win" | "loss" | "draw"; rating: number; opening?: string; tc: string }[];
  phase: Record<Phase, number | null>;
  counts: Record<MoveClass, number>;
  kinds: Record<ErrorKind, number>;
  openings: OpeningStat[];
  byColor: Record<"w" | "b", { games: number; acc: number; score: number } | null>;
  byTc: { tc: string; games: number; acc: number; score: number }[];
  maia?: {
    top1: number;
    engineMatch: number;
    avgSurprise: number;
    expectedLoss: number;
    avgLoss: number;
    fit?: { elo: number; ll: number }[];
    fitElo?: number;
    fitEdge?: "low" | "high";
    natural: number;
    lapse: number;
    rareFinds: number;
    trapsSet: number;
    avgRating: number;
  };
  time?: { lowTimeErrorShare: number; fastErrorShare: number; errors: number };
  insights: Insight[];
}

export function aggregate(items: Collected[]): ProfileAgg | null {
  if (!items.length) return null;
  const sorted = [...items].sort((a, b) => a.meta.endTime - b.meta.endTime);
  const W = (f: (c: Collected) => number) => {
    let s = 0, n = 0;
    for (const c of sorted) {
      s += f(c) * c.summary.moves;
      n += c.summary.moves;
    }
    return n ? s / n : 0;
  };
  const moves = sorted.reduce((s, c) => s + c.summary.moves, 0);
  const counts = { brilliant: 0, great: 0, best: 0, excellent: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 } as Record<MoveClass, number>;
  const kinds = { hung: 0, "allowed-mate": 0, "missed-mate": 0, "missed-tactic": 0, "threw-win": 0, positional: 0 } as Record<ErrorKind, number>;
  for (const c of sorted) {
    for (const k of Object.keys(counts) as MoveClass[]) counts[k] += c.summary.counts[k];
    for (const k of Object.keys(kinds) as ErrorKind[]) kinds[k] += c.summary.kinds[k];
  }
  const phase = {} as Record<Phase, number | null>;
  for (const ph of ["opening", "middlegame", "endgame"] as Phase[]) {
    let s = 0, n = 0;
    for (const c of sorted) {
      const p = c.summary.phase[ph];
      if (p) {
        s += p.acc * p.n;
        n += p.n;
      }
    }
    phase[ph] = n ? s / n : null;
  }

  const opMap = new Map<string, OpeningStat & { accSum: number }>();
  for (const c of sorted) {
    const fam = c.meta.family ?? "Unknown opening";
    const key = fam + "|" + c.color;
    const r = resultFor(c.meta, c.color);
    const o = opMap.get(key) ?? { family: fam, color: c.color, games: 0, wins: 0, draws: 0, losses: 0, acc: 0, accSum: 0 };
    o.games++;
    if (r === "win") o.wins++;
    else if (r === "draw") o.draws++;
    else o.losses++;
    o.accSum += c.summary.accuracy;
    opMap.set(key, o);
  }
  const openings = [...opMap.values()].map((o) => ({ ...o, acc: o.accSum / o.games })).sort((a, b) => b.games - a.games);

  const score = (cs: Collected[]) => cs.reduce((s, c) => s + (resultFor(c.meta, c.color) === "win" ? 1 : resultFor(c.meta, c.color) === "draw" ? 0.5 : 0), 0) / (cs.length || 1);
  const colorAgg = (col: "w" | "b") => {
    const cs = sorted.filter((c) => c.color === col);
    return cs.length ? { games: cs.length, acc: cs.reduce((s, c) => s + c.summary.accuracy, 0) / cs.length, score: score(cs) } : null;
  };
  const tcs = [...new Set(sorted.map((c) => c.meta.timeClass))];
  const byTc = tcs.map((tc) => {
    const cs = sorted.filter((c) => c.meta.timeClass === tc);
    return { tc, games: cs.length, acc: cs.reduce((s, c) => s + c.summary.accuracy, 0) / cs.length, score: score(cs) };
  });

  const withMaia = sorted.filter((c) => c.summary.maia);
  let maiaAgg: ProfileAgg["maia"];
  if (withMaia.length) {
    const WM = (f: (c: Collected) => number) => {
      let s = 0, n = 0;
      for (const c of withMaia) {
        s += f(c) * c.summary.moves;
        n += c.summary.moves;
      }
      return n ? s / n : 0;
    };
    const fits = withMaia.filter((c) => c.summary.maia!.fit);
    let fit: { elo: number; ll: number }[] | undefined;
    let fitElo: number | undefined;
    let fitEdge: "low" | "high" | undefined;
    if (fits.length) {
      const tot = fits.reduce((s, c) => s + c.summary.moves, 0);
      fit = FP_ELOS.map((elo, k) => ({ elo, ll: fits.reduce((s, c) => s + c.summary.maia!.fit![k].ll * c.summary.moves, 0) / tot }));
      const e = estimateElo(fit);
      fitElo = e.elo;
      fitEdge = e.edge;
    }
    maiaAgg = {
      top1: WM((c) => c.summary.maia!.top1),
      engineMatch: WM((c) => c.summary.maia!.engineMatch),
      avgSurprise: WM((c) => c.summary.maia!.avgSurprise),
      expectedLoss: WM((c) => c.summary.maia!.expectedLoss),
      avgLoss: WM((c) => c.summary.avgLoss),
      fit,
      fitElo,
      fitEdge,
      natural: withMaia.reduce((s, c) => s + c.summary.maia!.natural, 0),
      lapse: withMaia.reduce((s, c) => s + c.summary.maia!.lapse, 0),
      rareFinds: withMaia.reduce((s, c) => s + c.summary.maia!.rareFinds, 0),
      trapsSet: withMaia.reduce((s, c) => s + c.summary.maia!.trapsSet, 0),
      avgRating: withMaia.reduce((s, c) => s + c.summary.rating, 0) / withMaia.length,
    };
  }

  let timeAgg: ProfileAgg["time"];
  const withTime = sorted.filter((c) => c.summary.time);
  if (withTime.length) {
    const errors = withTime.reduce((s, c) => s + c.summary.time!.totalErrors, 0);
    const low = withTime.reduce((s, c) => s + c.summary.time!.lowTimeErrors, 0);
    const fast = withTime.reduce((s, c) => s + c.summary.time!.fastErrors, 0);
    timeAgg = { errors, lowTimeErrorShare: errors ? low / errors : 0, fastErrorShare: errors ? fast / errors : 0 };
  }

  const agg: ProfileAgg = {
    games: sorted.length,
    moves,
    accuracy: W((c) => c.summary.accuracy),
    avgLoss: W((c) => c.summary.avgLoss),
    trend: sorted.map((c) => ({ id: c.meta.id, t: c.meta.endTime, acc: c.summary.accuracy, res: resultFor(c.meta, c.color), rating: c.summary.rating, opening: c.meta.family, tc: c.meta.timeClass })),
    phase,
    counts,
    kinds,
    openings,
    byColor: { w: colorAgg("w"), b: colorAgg("b") },
    byTc,
    maia: maiaAgg,
    time: timeAgg,
    insights: [],
  };
  agg.insights = profileInsights(agg);
  return agg;
}

function profileInsights(a: ProfileAgg): Insight[] {
  const out: Insight[] = [];
  const errTotal = Object.values(a.kinds).reduce((s, v) => s + v, 0);
  const kinds = (Object.entries(a.kinds) as [ErrorKind, number][]).filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1]);
  if (errTotal >= 4 && kinds.length) {
    const [k, v] = kinds[0];
    out.push({ id: "kind", tone: "warn", title: `Your #1 leak: ${KIND_LABEL[k].toLowerCase()} (${Math.round((v / errTotal) * 100)}%)`, body: KIND_ADVICE[k] });
  }
  const ph = (["opening", "middlegame", "endgame"] as Phase[]).filter((p) => a.phase[p] !== null);
  if (ph.length >= 2) {
    const s = [...ph].sort((x, y) => a.phase[x]! - a.phase[y]!);
    if (a.phase[s[s.length - 1]]! - a.phase[s[0]]! >= 5)
      out.push({ id: "phase", tone: "warn", title: `Weakest phase: ${s[0]}`, body: `${a.phase[s[0]]!.toFixed(0)}% accuracy vs ${a.phase[s[s.length - 1]]!.toFixed(0)}% in the ${s[s.length - 1]}. Spend your study time there first.` });
    else out.push({ id: "phase", tone: "good", title: "Balanced across all phases", body: "No single phase of the game is dragging your accuracy down." });
  }
  if (a.maia) {
    const m = a.maia;
    if (m.expectedLoss > 0) {
      const ratio = m.avgLoss / m.expectedLoss;
      out.push({
        id: "bench",
        tone: ratio < 0.9 ? "good" : ratio > 1.25 ? "bad" : "info",
        title: ratio < 0.9 ? "You out-perform your rating" : ratio > 1.25 ? "You under-perform your rating" : "Right at your rating level",
        body: `Maia expects a ${Math.round(m.avgRating)}-rated player to lose ~${m.expectedLoss.toFixed(1)}% win chance per move in your positions. You lose ${m.avgLoss.toFixed(1)}%.`,
      });
    }
    if (m.fitElo)
      out.push({
        id: "fit",
        tone: "info",
        title: `Your play fingerprint: Maia ~${m.fitElo}${m.fitEdge ? (m.fitEdge === "low" ? "-" : "+") : ""}`,
        body: `Averaged over ${a.games} games the human model that best explains your moves is ${m.fitElo}, versus an average rating of ${Math.round(m.avgRating)}. ${m.fitElo > m.avgRating + 150 ? "You play more soundly than your rating — expect it to catch up." : m.fitElo < m.avgRating - 150 && m.fitEdge !== "high" ? "You're rated above how you play: you rely on opponents' errors or time." : m.fitEdge === "high" ? "That is the top of Maia's range, so your true level may be even higher." : ""}`,
      });
    const errs = m.natural + m.lapse;
    if (errs >= 5)
      out.push({
        id: "nature",
        tone: m.lapse / errs > 0.45 ? "warn" : "info",
        title: `${Math.round((m.natural / errs) * 100)}% of errors are "natural", ${Math.round((m.lapse / errs) * 100)}% are lapses`,
        body: m.lapse / errs > 0.45 ? "Many of your mistakes are moves you rarely make — a concentration, clock-management or blunder-check problem more than a knowledge gap." : "Most of your mistakes are ones many players at your level make — structured study (tactics, endgames, opening ideas) will pay off most.",
      });
    if (m.rareFinds > 0) out.push({ id: "finds", tone: "good", title: `${m.rareFinds} hard-to-find moves discovered`, body: "Moves the engine liked that <10% of players at your rating would find. That's your tactical vision showing." });
  }
  if (a.time && a.time.errors >= 5 && a.time.lowTimeErrorShare >= 0.3)
    out.push({ id: "time", tone: "warn", title: `${Math.round(a.time.lowTimeErrorShare * 100)}% of costly errors happen in time trouble`, body: "Time management is a skill: set a budget for the opening and keep a reserve for critical middlegame moments." });
  const col = a.byColor;
  if (col.w && col.b && Math.abs(col.w.score - col.b.score) >= 0.2) {
    const strong = col.w.score > col.b.score ? "White" : "Black";
    out.push({ id: "color", tone: "info", title: `Much stronger with ${strong}`, body: `Score ${(col.w.score * 100).toFixed(0)}% as White vs ${(col.b.score * 100).toFixed(0)}% as Black. Build a sturdier repertoire with the weaker colour.` });
  }
  const bad = a.openings.filter((o) => o.games >= 3).sort((x, y) => (x.wins + x.draws / 2) / x.games - (y.wins + y.draws / 2) / y.games)[0];
  if (bad && (bad.wins + bad.draws / 2) / bad.games < 0.4)
    out.push({ id: "open", tone: "warn", title: `Struggling with the ${bad.family} as ${bad.color === "w" ? "White" : "Black"}`, body: `${bad.wins}W ${bad.draws}D ${bad.losses}L at ${bad.acc.toFixed(0)}% accuracy. Review those games first.` });
  return out;
}
