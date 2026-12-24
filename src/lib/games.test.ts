import { describe, expect, it } from "vitest";
import { metaFromPgn, openingFromPgn, parseGame, parsePgnText, parseTimeControl, prettyTermination, resultFor, userColor } from "./games";
import type { GameMeta } from "./games";

const BLITZ_PGN = [
  '[Event "Rated blitz game"]',
  '[Site "https://www.chess.com/game/123"]',
  '[UTCDate "2024.06.01"]',
  '[UTCTime "10:00:00"]',
  '[White "Alice"]',
  '[Black "Bob"]',
  '[Result "1-0"]',
  '[WhiteElo "1500"]',
  '[BlackElo "1480"]',
  '[TimeControl "300+2"]',
  '[Termination "Normal"]',
  "",
  "1. e4 {[%clk 0:04:58]} c5 {[%clk 0:04:57]} 2. Nf3 {[%clk 0:04:55]} d6 {[%clk 0:03:00.5]} 1-0",
].join("\n");

function metaFor(pgn: string): GameMeta {
  return metaFromPgn(pgn);
}

describe("parseTimeControl", () => {
  it.each([
    ["600+1", { base: 600, inc: 1 }],
    ["60+0", { base: 60, inc: 0 }],
    ["300", { base: 300, inc: 0 }],
    ["", { base: 0, inc: 0 }],
    ["-", { base: 0, inc: 0 }],
  ])("parses %s", (tc, expected) => {
    expect(parseTimeControl(tc)).toEqual(expected);
  });

  it("treats multi-session time controls as untimed", () => {
    // "60/10+30" would produce NaN as a base — the parser must reject it, because
    // clock reconstruction across sessions is meaningless.
    expect(parseTimeControl("60/10+30")).toEqual({ base: 0, inc: 0 });
    expect(parseTimeControl("1/259200")).toEqual({ base: 0, inc: 0 });
  });
});

describe("parseGame / parsePgnText", () => {
  it("parses moves, uci, colors and clock comments", () => {
    const g = parseGame(metaFor(BLITZ_PGN));
    expect(g).not.toBeNull();
    expect(g!.moves.map((m) => m.san)).toEqual(["e4", "c5", "Nf3", "d6"]);
    expect(g!.moves[0].uci).toBe("e2e4");
    expect(g!.moves[1].color).toBe("b");
    expect(g!.moves[0].clock).toBeCloseTo(298);
    expect(g!.moves[1].clock).toBeCloseTo(297);
    expect(g!.moves[3].clock).toBeCloseTo(180.5);
    expect(g!.fens.length).toBe(g!.moves.length + 1);
    expect(g!.startFen).toContain("w KQkq");
  });

  it("skips variations and comments outside the main line", () => {
    const pgn = '[Result "*"]\n\n1. d4 (1. e4 e5 (1. c4 e6)) d5 {[%clk 0:05:00]} 2. c4 *';
    const meta = metaFor(pgn);
    const g = parsePgnText(pgn, meta, "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
    expect(g!.moves.map((m) => m.san)).toEqual(["d4", "d5", "c4"]);
    // A [%clk] comment belongs to the move played just before it (d5 here).
    expect(g!.moves[1].clock).toBe(300);
    expect(g!.moves[0].clock).toBeUndefined();
  });

  it("records promotions in uci and san", () => {
    const pgn = '[Result "*"]\n\n1. e4 d5 2. exd5 c6 3. dxc6 Nf6 4. cxb7 Bd7 5. bxa8=N *';
    const g = parseGame(metaFor(pgn));
    expect(g!.moves[8].uci).toBe("b7a8n");
    expect(g!.moves[8].san).toBe("bxa8=N");
    expect(g!.moves[8].promotion).toBe("n");
  });

  it("keeps the moves before an illegal one (partial parse) instead of throwing", () => {
    const pgn = '[Result "*"]\n\n1. e4 Z9 *';
    const g = parseGame(metaFor(pgn));
    expect(g!.moves.map((m) => m.san)).toEqual(["e4"]);
  });

  it("returns null — not a crash — for a PGN with a malformed [FEN] tag", () => {
    // Regression: `new Chess(startFen)` used to throw out of parseGame and
    // white-screen the app on paste-import.
    const pgn = '[Event "t"]\n[FEN "this is not a fen"]\n\n1. e4 e5 *';
    expect(parseGame(metaFor(pgn))).toBeNull();
  });

  it("returns null for a PGN with no moves", () => {
    expect(parseGame(metaFor('[Result "*"]\n\n*'))).toBeNull();
  });
});

describe("metaFromPgn", () => {
  it("derives the time class from the time control", () => {
    expect(metaFor('[TimeControl "60+0"]\n[Result "*"]\n\n1. e4 *').timeClass).toBe("bullet");
    expect(metaFor('[TimeControl "300+2"]\n[Result "*"]\n\n1. e4 *').timeClass).toBe("blitz");
    expect(metaFor('[TimeControl "900+10"]\n[Result "*"]\n\n1. e4 *').timeClass).toBe("rapid");
    expect(metaFor('[TimeControl "1/259200"]\n[Result "*"]\n\n1. e4 *').timeClass).toBe("daily");
  });

  it("uses UTCDate/UTCTime for endTime instead of 'now'", () => {
    const meta = metaFor('[UTCDate "2024.06.01"]\n[UTCTime "10:00:00"]\n[Result "*"]\n\n1. e4 *');
    expect(meta.endTime).toBe(new Date("2024-06-01T10:00:00Z").getTime() / 1000);
  });

  it("hashes the pgn into a stable id and reads sides", () => {
    const meta = metaFor('[White "Alice"]\n[Black "Bob"]\n[WhiteElo "1700"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 *');
    expect(meta.white.username).toBe("Alice");
    expect(meta.black.username).toBe("Bob");
    expect(meta.white.rating).toBe(1700);
    expect(meta.result).toBe("1-0");
    expect(meta.id).toBe(metaFromPgn('[White "Alice"]\n[Black "Bob"]\n[WhiteElo "1700"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 *').id);
  });
});

describe("openingFromPgn", () => {
  it("derives opening and family from ECOUrl", () => {
    const r = openingFromPgn('[ECO "B90"]\n[ECOUrl "https://www.chess.com/openings/Sicilian-Defense-Najdorf-Variation-6.Bg5-e5"]');
    expect(r.eco).toBe("B90");
    expect(r.opening).toBe("Sicilian Defense Najdorf Variation");
    expect(r.family).toBe("Sicilian Defense");
  });

  it("returns only eco when there is no ECOUrl", () => {
    expect(openingFromPgn('[ECO "C20"]')).toEqual({ eco: "C20" });
  });
});

describe("side helpers", () => {
  const meta = metaFor('[White "Alice"]\n[Black "Bob"]\n[Result "0-1"]\n[Termination "Normal"]\n\n1. e4 c5 0-1');

  it("userColor matches case-insensitively", () => {
    expect(userColor(meta, "ALICE")).toBe("w");
    expect(userColor(meta, "bob")).toBe("b");
    expect(userColor(meta, "carol")).toBeNull();
  });

  it("resultFor flips per color", () => {
    expect(resultFor(meta, "w")).toBe("loss");
    expect(resultFor(meta, "b")).toBe("win");
  });

  it("prettyTermination maps the losing side's result", () => {
    // chess.com API shape: the losing side carries a descriptive result string
    const chessComMeta = { ...meta, white: { ...meta.white, result: "checkmated" }, black: { ...meta.black, result: "win" } };
    expect(prettyTermination(chessComMeta)).toBe("checkmate");
  });
});
