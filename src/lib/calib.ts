// Elo calibration curves for the quick engine scan.
//
// The scan measures how much centipawn loss a player makes against a shallow
// Stockfish pass and how often they cross the "serious mistake" threshold, then
// maps both through log-linear curves anchored on typical club-to-master play.
// These are deliberately simple, monotone estimates — good enough to place a
// player within a few hundred Elo quickly, and always reported with a range.

/** Mean centipawn loss → Elo. Anchors: 100cp≈960, 47cp≈1600, 30cp≈2000, 18cp≈2440. */
export function eloFromAcpl(acpl: number): number {
  const l = Math.max(1, acpl);
  return Math.round(clamp(4944 - 866 * Math.log(l), 400, 3000));
}

/** Share of moves that lose ≥10% win chance → Elo. Anchors: 6%≈2000, 12%≈1500, 21%≈1100. */
export function eloFromErrRate(rate: number): number {
  const r = Math.max(0.004, rate);
  return Math.round(clamp(-28 - 721 * Math.log(r), 400, 3000));
}

/** Inverse of eloFromErrRate: the mistake rate expected of a player at `rating`. */
export function expectedErrRate(rating: number): number {
  return Math.exp(-(rating + 28) / 721);
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}
