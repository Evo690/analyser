import { describe, expect, it } from "vitest";
import { buildReview, scoreToWp, type GameAnalysis, type PositionEval } from "./analysis";
import type { EngineLine } from "./stockfish";
import { metaFromPgn, parseGame, type ParsedGame } from "./games";
import { aggregate, collect, gameInsights, keyMoments } from "./insights";

function line(uci: string, cp: number): EngineLine {
  return { uci, pv: [uci], cp, mate: null, wp: scoreToWp(cp, null), depth: 14 };
}

function parsedGame(pgn: string, white = "Alice", black = "Bob"): ParsedGame {
  const g = parseGame(metaFromPgn(`[White "${white}"]\n[Black "${black}"]\n[WhiteElo "1500"]\n[BlackElo "1500"]\n[TimeControl "600+3"]\n[Result "*"]\n\n${pgn}`));
  if (!g) throw new Error("test PGN failed to parse: " + pgn);
  return g;
}

function analysisFor(game: ParsedGame, topUcis: string[]): GameAnalysis {
  return {
    id: game.meta.id,
    sig: "test",
    engineId: "test",
    engineName: "Test",
    presetId: "standard",
    depth: 14,
    maia: false,
    createdAt: 0,
    positions: game.fens.map((fen, i): PositionEval => ({ fen, lines: [line(topUcis[i] ?? "a1a2", 30)] })),
  };
}

// White's second move (Nf3) is a blunder: the engine wanted d4 (+6) and after Nf3
// black stands better (+8), while every other move matches its top line.
const GAME_A_PGN = "1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 *";
const gameA = parsedGame(GAME_A_PGN);
const TOP_A = ["e2e4", "e7e5", "d2d4", "b8c6", "f1c4", "f8c5", "d1e2"];
const analysisA: GameAnalysis = {
  id: gameA.meta.id,
  sig: "test",
  engineId: "test",
  engineName: "Test",
  presetId: "standard",
  depth: 14,
  maia: false,
  createdAt: 0,
  positions: gameA.fens.map((fen, i): PositionEval => ({ fen, lines: [line(TOP_A[i], i === 2 ? 600 : i === 3 ? 800 : 30)] })),
};
const reviewA = buildReview(gameA, analysisA);

describe("buildReview + keyMoments", () => {
  it("surfaces the blunder as a key moment", () => {
    const blunder = reviewA.moves[2];
    expect(blunder.cls).toBe("blunder");
    expect(blunder.kind).toBe("threw-win");
    expect(blunder.san).toBe("Nf3");
    const moments = keyMoments(reviewA);
    expect(moments.some((m) => m.ply === 2)).toBe(true);
    // moments are returned in game order after relevance sorting
    expect([...moments].sort((a, b) => a.ply - b.ply)).toEqual(moments);
  });
});

describe("collect", () => {
  it("builds a per-player summary for the named account", () => {
    const c = collect(gameA.meta, analysisA, "Alice");
    expect(c).not.toBeNull();
    expect(c!.color).toBe("w");
    expect(c!.summary.moves).toBe(3);
    expect(c!.summary.counts.blunder).toBe(1);
    expect(c!.summary.counts.best).toBe(2);
    expect(c!.summary.kinds["threw-win"]).toBe(1);
    expect(c!.summary.accuracy).toBeLessThan(60);
    expect(c!.opp.moves).toBe(3);
    expect(c!.opp.counts.blunder).toBe(0);
  });

  it("returns null when the account isn't a player", () => {
    expect(collect(gameA.meta, analysisA, "carol")).toBeNull();
  });

  it("rejects analyses that don't match the game length", () => {
    const short = { ...analysisA, positions: analysisA.positions.slice(0, 3) };
    expect(collect(gameA.meta, short, "alice")).toBeNull();
  });
});

describe("aggregate", () => {
  // Second game: Alice as Black (Bob plays White), everything matches top moves.
  const gameB = parsedGame("1. d4 d5 2. c4 e6 3. Nc3 Nf6 *", "Bob", "Alice");
  const analysisB = analysisFor(gameB, ["d2d4", "d7d5", "c2c4", "e7e6", "b1c3", "g8f6", "c4d5"]);

  const items = [collect(gameA.meta, analysisA, "alice")!, collect(gameB.meta, analysisB, "alice")!];

  const agg = aggregate(items)!;

  it("rolls up games, moves and move-quality counts", () => {
    expect(agg.games).toBe(2);
    // Only the player's own moves are summarized: 3 as White + 3 as Black.
    expect(agg.moves).toBe(6);
    expect(agg.counts.blunder).toBe(1);
    expect(agg.counts.best).toBe(5);
    expect(agg.trend.length).toBe(2);
    expect(agg.trend.every((t) => t.acc >= 0 && t.acc <= 100)).toBe(true);
  });

  it("splits by color and time class", () => {
    expect(agg.byColor.w?.games).toBe(1);
    expect(agg.byColor.b?.games).toBe(1);
    expect(agg.byTc.length).toBe(1);
    expect(agg.byTc[0].games).toBe(2);
  });

  it("keys openings per color and carries accuracy", () => {
    expect(agg.openings.length).toBe(2);
    expect(agg.openings.every((o) => o.games === 1 && o.acc > 0)).toBe(true);
    expect(agg.openings.map((o) => o.color).sort()).toEqual(["b", "w"]);
  });

  it("produces profile insights", () => {
    expect(Array.isArray(agg.insights)).toBe(true);
    // One clear blunder drove the accuracy gap: the weakest-phase / leak notes must exist or the summary is empty.
    expect(agg.phase.opening).not.toBeNull();
  });

  it("returns null for an empty set", () => {
    expect(aggregate([])).toBeNull();
  });
});

describe("gameInsights", () => {
  it("reports the accuracy gap and the turning point for the blundering side", () => {
    const insights = gameInsights(gameA, reviewA, "w");
    const ids = insights.map((i) => i.id);
    expect(ids).toContain("acc");
    expect(ids).toContain("turning");
    const turning = insights.find((i) => i.id === "turning")!;
    expect(turning.ply).toBe(2);
    expect(turning.body).toContain("d4"); // the engine's preference is named
  });

  it("stays quiet for a clean game", () => {
    const gameB = parsedGame("1. d4 d5 2. c4 e6 *");
    const analysisB = analysisFor(gameB, ["d2d4", "d7d5", "c2c4", "e7e6", "d4d5"]);
    const reviewB = buildReview(gameB, analysisB);
    const insights = gameInsights(gameB, reviewB, "w");
    expect(insights.every((i) => i.id !== "turning")).toBe(true);
  });
});
