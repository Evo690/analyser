import { describe, expect, it } from "vitest";
import { estimatePerformance } from "./elo";

describe("estimatePerformance", () => {
  it("returns null with no valid games", () => {
    expect(estimatePerformance([])).toBeNull();
    expect(estimatePerformance([{ opponentRating: 0, score: 1 }, { opponentRating: NaN, score: 0.5 }])).toBeNull();
  });

  it("filters invalid opponent ratings", () => {
    const r = estimatePerformance([
      { opponentRating: 1500, score: 1 },
      { opponentRating: -5, score: 0 },
      { opponentRating: NaN, score: 1 },
    ])!;
    // Only the 1500-opponent win is counted → all wins vs 1500.
    expect(r.opponentRating).toBe(1500);
    expect(r.scorePct).toBe(100);
  });

  it("scores all wins against equal opposition above the pool rating", () => {
    const games = [1, 1, 1, 1, 1].map((s) => ({ opponentRating: 1500, score: s as 0 | 0.5 | 1 }));
    const r = estimatePerformance(games)!;
    // Perfect score is bounded by the half-game prior: p = 5.5/6 ≈ 0.917 → ~1920.
    expect(r.rating).toBeGreaterThan(1800);
    expect(r.rating).toBeLessThan(2000);
    expect(r.scorePct).toBe(100);
    expect(r.uncertainty).toBeGreaterThan(0);
    expect(r.effectiveGames).toBeGreaterThan(1);
    expect(r.effectiveGames).toBeLessThanOrEqual(5);
  });

  it("scores all losses below the pool rating", () => {
    const games = [0, 0, 0, 0].map((s) => ({ opponentRating: 1500, score: s as 0 | 0.5 | 1 }));
    const r = estimatePerformance(games)!;
    expect(r.rating).toBeLessThan(1500);
    expect(r.scorePct).toBe(0);
  });

  it("recovers the pool rating on an even score", () => {
    // Draws regardless of ordering → exactly the pool rating.
    const games: { opponentRating: number; score: 0 | 0.5 | 1 }[] = [
      { opponentRating: 1500, score: 0.5 },
      { opponentRating: 1500, score: 0.5 },
    ];
    const r = estimatePerformance(games)!;
    expect(r.rating).toBe(1500);
  });

  it("lets the most recent game (index 0) tip an even record", () => {
    // Callers pass newest-first; a recent win biases the estimate upward.
    const games: { opponentRating: number; score: 0 | 0.5 | 1 }[] = [
      { opponentRating: 1500, score: 1 },
      { opponentRating: 1500, score: 0 },
    ];
    const r = estimatePerformance(games)!;
    expect(r.rating).toBe(1510);
  });

  it("rounds to the nearest 10 and clamps to a sane range", () => {
    const r = estimatePerformance([{ opponentRating: 3000, score: 1 }])!;
    expect(r.rating % 10).toBe(0);
    expect(r.rating).toBeLessThanOrEqual(3500);
    expect(r.rating).toBeGreaterThanOrEqual(100);
  });
});
