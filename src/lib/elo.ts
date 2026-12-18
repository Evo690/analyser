export interface PerformanceGame {
  opponentRating: number;
  score: 0 | 0.5 | 1;
}

export interface EloEstimate {
  rating: number;
  uncertainty: number;
  scorePct: number;
  opponentRating: number;
  effectiveGames: number;
}

/**
 * Recent performance rating using the standard Elo score/log-odds relationship.
 * Newer games receive slightly more weight; a half-game prior keeps short or
 * perfect streaks finite. This is a form estimate, not a replacement rating.
 */
export function estimatePerformance(games: PerformanceGame[]): EloEstimate | null {
  const valid = games.filter((g) => Number.isFinite(g.opponentRating) && g.opponentRating > 0);
  if (!valid.length) return null;
  let weightSum = 0;
  let weightSquares = 0;
  let weightedScore = 0;
  let weightedOpponent = 0;
  valid.forEach((g, i) => {
    const w = Math.pow(0.92, i);
    weightSum += w;
    weightSquares += w * w;
    weightedScore += w * g.score;
    weightedOpponent += w * g.opponentRating;
  });
  const p = (weightedScore + 0.5) / (weightSum + 1);
  const rating = weightedOpponent / weightSum + 400 * Math.log10(p / (1 - p));
  const effectiveGames = (weightSum * weightSum) / weightSquares;
  return {
    rating: Math.max(100, Math.min(3500, Math.round(rating / 10) * 10)),
    uncertainty: Math.round(350 / Math.sqrt(effectiveGames)),
    scorePct: (weightedScore / weightSum) * 100,
    opponentRating: weightedOpponent / weightSum,
    effectiveGames,
  };
}
