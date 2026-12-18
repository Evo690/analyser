// Fair-play heuristics: flags moves that are very unlike what a human would play.
//
// Everything here is a heuristic, not a verdict — it combines three cheap signals:
//   1. engine-perfect play in critical positions (big gap between best and 2nd best),
//   2. instant moves in those positions (humans pause on the hard ones),
//   3. when the Maia human model is available, moves almost no one at that rating plays.
// A game-level layer then checks consistency: critical-move conversion far above
// human norms, and a mistake rate far below what the rating implies.
// Use it as a nudge to look closer, never as proof.

import type { Phase } from "./analysis";
import { expectedErrRate } from "./calib";

export interface SuspicionMove {
  ply: number;
  color: "w" | "b";
  san: string;
  isBest: boolean;
  loss: number; // win-chance points (0-100) the move gave away
  gapToSecond?: number; // win-chance gap between best and 2nd-best move
  maiaP?: number; // human-model probability of the played move
  timeSpent?: number; // seconds spent on the move
  phase: Phase;
}

export interface MoveFlag {
  ply: number;
  color: "w" | "b";
  san: string;
  score: number;
  reasons: string[];
}

export interface FairPlayStats {
  moves: number;
  critical: number; // positions with a clearly best move (gap ≥ 6)
  criticalPerfect: number; // ...where the player found it
  bestRate: number;
  errRate: number; // share losing ≥10% win chance
  scoreSum: number; // sum of move scores ≥ 0.35 (feeds aggregation)
}

export type FairLevel = "clean" | "watch" | "suspicious" | "likely";

export interface FairPlay {
  score: number; // 0..1
  level: FairLevel;
  flags: MoveFlag[]; // score ≥ FLAG_AT, sorted by score desc
  stats: FairPlayStats;
  hasMaia: boolean;
  rating: number;
}

export const FLAG_AT = 0.5;
const MIN_PLY = 8; // opening prep is normal; ignore the first few plies

export const LEVEL_META: Record<FairLevel, { label: string; color: string; desc: string }> = {
  clean: { label: "Looks human", color: "#4ade80", desc: "Nothing in this sample stands out as non-human." },
  watch: { label: "Worth a look", color: "#fbbf24", desc: "A few moves are harder to explain than usual — small samples do this too." },
  suspicious: { label: "Suspicious", color: "#fb923c", desc: "Engine-perfect play in critical positions, far above human norms." },
  likely: { label: "Likely assisted", color: "#f43f5e", desc: "Consistent, machine-like precision across many critical moments." },
};

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

function moveScore(m: SuspicionMove, opts: FairOpts): { score: number; reasons: string[] } {
  const { rating, hasMaia, useTime = true } = opts;
  const reasons: string[] = [];
  let score = 0;
  if (m.ply < MIN_PLY) return { score: 0, reasons };
  const engineGood = m.isBest || m.loss <= 1;
  if (!engineGood) return { score: 0, reasons };

  const gap = m.gapToSecond ?? 0;
  const critical = gap >= 6;
  const humanKnows = hasMaia && m.maiaP !== undefined;

  if (critical) {
    const mag = clamp01((gap - 6) / 14); // 0 at gap 6 → 1 at gap 20
    let c = 0.35 + 0.45 * mag;
    // if plenty of humans also play it, it isn't a machine-only find
    if (humanKnows) c *= 1 - Math.min(0.8, (m.maiaP as number) * 2.5);
    if (c > 0) {
      score += c;
      reasons.push(`engine's first choice by ${gap.toFixed(0)}% in a critical position`);
    }
  }

  if (humanKnows) {
    const p = m.maiaP as number;
    if (p < 0.05) {
      const add = 0.4 * ((0.05 - p) / 0.05);
      score += add;
      reasons.push(`only ${(p * 100).toFixed(1)}% of ${rating}-rated players go here`);
    }
  }

  if (useTime && m.timeSpent !== undefined && m.timeSpent <= 1.5 && critical && gap >= 8) {
    score += 0.15;
    reasons.push(`answered in ${m.timeSpent < 1 ? m.timeSpent.toFixed(1) : m.timeSpent.toFixed(0)}s`);
  }

  return { score: Math.min(1, score), reasons };
}

export interface FairOpts {
  rating: number;
  hasMaia: boolean;
  /** Whether clock data can inform the score (skip for bullet — everyone plays fast there). */
  useTime?: boolean;
}

/** Fair-play assessment for one player's moves from a single game. */
export function fairPlay(moves: SuspicionMove[], opts: FairOpts): FairPlay {
  const { rating, hasMaia } = opts;
  const usable = moves.filter((m) => m.ply >= MIN_PLY);
  const flags: MoveFlag[] = [];
  let scoreSum = 0;
  let critical = 0,
    criticalPerfect = 0,
    best = 0,
    errs = 0;
  for (const m of usable) {
    const gap = m.gapToSecond ?? 0;
    if (gap >= 6) {
      critical++;
      if (m.isBest) criticalPerfect++;
    }
    if (m.isBest) best++;
    if (m.loss >= 10) errs++;
    const s = moveScore(m, opts);
    if (s.score >= 0.35) scoreSum += s.score;
    if (s.score >= FLAG_AT) flags.push({ ply: m.ply, color: m.color, san: m.san, score: s.score, reasons: s.reasons });
  }
  flags.sort((a, b) => b.score - a.score);

  const stats: FairPlayStats = {
    moves: usable.length,
    critical,
    criticalPerfect,
    bestRate: usable.length ? best / usable.length : 0,
    errRate: usable.length ? errs / usable.length : 0,
    scoreSum,
  };
  const score = levelScore(stats, rating, scoreSum, 1);
  return { score, level: levelOf(score), flags, stats, hasMaia, rating };
}

function levelScore(stats: FairPlayStats, rating: number, scoreSum: number, games: number): number {
  if (!stats.moves) return 0;
  // flagged-move density, normalised so it takes several games of flags to max out
  const moveComp = clamp01(scoreSum / (2.2 + 1.1 * (games - 1)));
  // critical-move conversion far above human norms
  let cons = 0;
  if (stats.critical >= 6) {
    const ratio = stats.criticalPerfect / stats.critical;
    cons = clamp01((ratio - 0.7) / 0.3) * 0.35;
  }
  // mistake rate far below what this rating normally produces
  // (only when the sample is long enough that zero-ish errors is actually unlikely)
  let lowErr = 0;
  if (stats.moves >= 15) {
    const implied = expectedErrRate(rating);
    if (implied * stats.moves >= 3 && stats.errRate < 0.5 * implied) lowErr = clamp01((0.5 - stats.errRate / implied) / 0.5) * 0.35;
  }
  return clamp01(Math.max(moveComp, cons + lowErr));
}

export function levelOf(score: number): FairLevel {
  if (score < 0.22) return "clean";
  if (score < 0.42) return "watch";
  if (score < 0.68) return "suspicious";
  return "likely";
}

/** Pool several games' assessments of the same player into one verdict. */
export function aggregateFair(parts: FairPlay[]): FairPlay | null {
  if (!parts.length) return null;
  const pooled: FairPlayStats = { moves: 0, critical: 0, criticalPerfect: 0, bestRate: 0, errRate: 0, scoreSum: 0 };
  let ratingSum = 0;
  const flags: MoveFlag[] = [];
  for (const p of parts) {
    pooled.moves += p.stats.moves;
    pooled.critical += p.stats.critical;
    pooled.criticalPerfect += p.stats.criticalPerfect;
    pooled.scoreSum += p.stats.scoreSum;
    pooled.errRate += p.stats.errRate * p.stats.moves;
    ratingSum += p.rating;
    flags.push(...p.flags);
  }
  pooled.bestRate = 0;
  pooled.errRate = pooled.moves ? pooled.errRate / pooled.moves : 0;
  const rating = Math.round(ratingSum / parts.length);
  const score = levelScore(pooled, rating, pooled.scoreSum, parts.length);
  flags.sort((a, b) => b.score - a.score);
  return {
    score,
    level: levelOf(score),
    flags,
    stats: pooled,
    hasMaia: parts.some((p) => p.hasMaia),
    rating,
  };
}

/** Fair-play assessment for one side of a fully analyzed game. */
export function fairPlayFor(
  moves: { ply: number; color: "w" | "b"; san: string; isBest: boolean; loss: number; gapToSecond?: number; maiaP?: number; timeSpent?: number; phase: Phase }[],
  color: "w" | "b",
  opts: FairOpts,
): FairPlay {
  return fairPlay(
    moves.filter((m) => m.color === color),
    opts,
  );
}
