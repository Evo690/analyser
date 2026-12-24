import { describe, expect, it } from "vitest";
import { estimateElo, fmtEval, humanStats, moveAccuracy, posEvalWhite, pvToSan, sanFromUci, scoreToWp, buildReview } from "./analysis";
import type { GameAnalysis, PositionEval } from "./analysis";
import type { EngineLine } from "./stockfish";
import { metaFromPgn, parseGame, type ParsedGame } from "./games";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

function line(uci: string, cp: number, depth = 14, extra: Partial<EngineLine> = {}): EngineLine {
  return { uci, pv: [uci], cp, mate: null, wp: scoreToWp(cp, null), depth, ...extra };
}

function parsed(pgn: string): ParsedGame {
  const g = parseGame(metaFromPgn(`[White "Alice"]\n[Black "Bob"]\n[WhiteElo "1500"]\n[BlackElo "1500"]\n[Result "*"]\n\n${pgn}`));
  if (!g) throw new Error("test PGN failed to parse: " + pgn);
  return g;
}

describe("win probability conversions", () => {
  it("cpToWp/scoreToWp are monotonic and bounded", () => {
    const pts = [-1500, -500, -100, 0, 100, 500, 1500].map((cp) => scoreToWp(cp, null));
    for (let i = 1; i < pts.length; i++) expect(pts[i]).toBeGreaterThan(pts[i - 1]);
    expect(scoreToWp(0, null)).toBe(50);
    expect(scoreToWp(null, 1)).toBe(100);
    expect(scoreToWp(null, -1)).toBe(0);
  });

  it("fmtEval formats mates and centipawns", () => {
    expect(fmtEval(35, null)).toBe("+0.35");
    expect(fmtEval(-120, null)).toBe("-1.20");
    expect(fmtEval(0, null)).toBe("0.00");
    expect(fmtEval(null, 3)).toBe("M3");
    expect(fmtEval(null, -3)).toBe("-M3");
    expect(fmtEval(null, 0)).toBe("#");
    expect(fmtEval(null, null)).toBe("–");
  });
});

describe("posEvalWhite", () => {
  it("flips the perspective for black-to-move positions", () => {
    const p: PositionEval = { fen: START.replace(" w ", " b "), lines: [line("e7e5", 30)] };
    const e = posEvalWhite(p);
    expect(e.wp).toBeCloseTo(100 - scoreToWp(30, null));
    expect(e.cp).toBe(-30);
  });

  it("reads terminal positions", () => {
    expect(posEvalWhite({ fen: START, terminal: "mate", lines: [] }).wp).toBe(0); // black delivered mate
    expect(posEvalWhite({ fen: START, terminal: "stalemate", lines: [] }).wp).toBe(50);
    expect(posEvalWhite({ fen: START, lines: [] }).wp).toBe(50);
  });
});

describe("san helpers", () => {
  it("sanFromUci converts uci to san, falling back to the uci", () => {
    expect(sanFromUci(START, "e2e4")).toBe("e4");
    expect(sanFromUci(START, "e9e9")).toBe("e9e9"); // illegal → passthrough
  });

  it("pvToSan stops at the first illegal move", () => {
    expect(pvToSan(START, ["e2e4", "e7e5", "g1f3", "b8c6", "f3g5"])).toEqual(["e4", "e5", "Nf3", "Nc6", "Ng5"]);
    expect(pvToSan(START, ["e2e4", "a1a2"])).toEqual(["e4"]);
  });
});

describe("moveAccuracy", () => {
  it("is ~100 for no loss and clamps to >= 0", () => {
    expect(moveAccuracy(0)).toBeGreaterThan(99.99);
    expect(moveAccuracy(100)).toBeGreaterThanOrEqual(0);
    expect(moveAccuracy(100)).toBeLessThanOrEqual(100);
  });
});

describe("humanStats", () => {
  it("weights expected loss by the human move distribution and reports unknown mass", () => {
    const pos: PositionEval = {
      fen: START,
      lines: [line("e2e4", 30)],
      maia: { elo: 1500, oppo: 1500, moves: [{ uci: "e2e4", p: 0.5 }, { uci: "d2d4", p: 0.3 }], winStm: 50 },
    };
    const hs = humanStats(pos)!;
    // e2e4 is known (loss 0); d2d4 is unknown → pessimistically scored 2wp below the worst known line.
    expect(hs.difficulty).toBeCloseTo((0.5 * 0 + 0.3 * 2) / 0.8, 5);
    expect(hs.blunderProb).toBe(0);
    expect(hs.unknown).toBeCloseTo(0.3 / 0.8, 5);
  });

  it("returns null without maia data", () => {
    expect(humanStats({ fen: START, lines: [line("e2e4", 30)] })).toBeNull();
  });
});

describe("buildReview", () => {
  it("marks engine-top moves as best", () => {
    const game = parsed("1. e4 e5 2. Nf3 Nc6 *");
    const topFor = [line("e2e4", 30), line("e7e5", 30), line("g1f3", 30), line("b8c6", 25), line("g1f3", 25)];
    const analysis: GameAnalysis = {
      id: game.meta.id,
      sig: "test",
      engineId: "test",
      engineName: "Test",
      presetId: "standard",
      depth: 14,
      maia: false,
      createdAt: 0,
      positions: game.fens.map((fen, i) => ({ fen, lines: [topFor[i]] })),
    };
    const review = buildReview(game, analysis);
    expect(review.moves.map((m) => m.cls)).toEqual(["best", "best", "best", "best"]);
    expect(review.moves.every((m) => m.isBest && m.loss === 0 && m.acc > 99.9)).toBe(true);
    expect(review.moves.every((m) => m.phase === "opening")).toBe(true);
    expect(review.w.accuracy).toBeGreaterThan(90);
    expect(review.w.acpl).toBe(0);
  });

  it("grades a blunder with an error kind and the best alternative", () => {
    // 1. g4?! — the move isn't in the engine's lines and hands black a huge edge.
    const game = parsed("1. g4 *");
    const after: PositionEval = { fen: game.fens[1], lines: [line("d8h4", 800)] }; // black to move, +8
    const analysis: GameAnalysis = {
      id: game.meta.id,
      sig: "test",
      engineId: "test",
      engineName: "Test",
      presetId: "standard",
      depth: 14,
      maia: false,
      createdAt: 0,
      positions: [{ fen: game.fens[0], lines: [line("d2d4", 30)] }, after],
    };
    const review = buildReview(game, analysis);
    const m = review.moves[0];
    expect(m.cls).toBe("blunder");
    expect(m.isBest).toBe(false);
    expect(m.best?.san).toBe("d4");
    // Black to move after g4 with an +8 eval → white's win chance collapsed.
    expect(m.wpAfter).toBeCloseTo(100 - scoreToWp(800, null));
    expect(m.loss).toBeGreaterThan(20);
    expect(m.kind).toBe("positional");
    expect(review.w.kinds.positional).toBe(1);
  });
});

describe("estimateElo", () => {
  it("peaks in the interior via parabolic interpolation", () => {
    const fit = [
      { elo: 1000, ll: -1.0 },
      { elo: 1300, ll: -0.5 },
      { elo: 1600, ll: -0.2 },
      { elo: 1900, ll: -0.6 },
      { elo: 2200, ll: -1.4 },
      { elo: 2500, ll: -3.0 },
    ];
    const est = estimateElo(fit);
    expect(est.edge).toBeUndefined();
    // Vertex of the parabola through (1300,-0.5), (1600,-0.2), (1900,-0.6):
    // x = 1600 − 300·(−0.6−(−0.5)) / (2·(−0.7)) ≈ 1579 — pulled toward the flatter side.
    expect(est.elo).toBe(1579);
  });

  it("flags fits pinned at either end of the range", () => {
    const low = [
      { elo: 1000, ll: -0.1 },
      { elo: 1300, ll: -0.5 },
      { elo: 1600, ll: -1.0 },
    ];
    expect(estimateElo(low)).toEqual({ elo: 1000, edge: "low" });
    const high = [
      { elo: 1000, ll: -3.0 },
      { elo: 1300, ll: -1.0 },
      { elo: 1600, ll: -0.1 },
    ];
    expect(estimateElo(high)).toEqual({ elo: 1600, edge: "high" });
  });
});
