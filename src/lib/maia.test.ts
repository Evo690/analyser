import { describe, expect, it } from "vitest";
import { MAIA_MAX_ELO, MAIA_MIN_ELO, MAIA_MODELS, mirrorFen, mirrorUci } from "./maia";

describe("mirrorUci", () => {
  it("mirrors both squares, keeping promotion suffixes", () => {
    expect(mirrorUci("e2e4")).toBe("e7e5");
    expect(mirrorUci("g1f3")).toBe("g8f6");
    expect(mirrorUci("a7a8q")).toBe("a2a1q");
    expect(mirrorUci("e1g1")).toBe("e8g8"); // castling
  });
});

describe("mirrorFen", () => {
  it("mirrors the starting position to black's turn", () => {
    expect(mirrorFen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1")).toBe("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1");
  });

  it("swaps piece colors, flips ranks and castling rights", () => {
    // a black pawn on d5 and a white pawn on e4, white to move;
    // mirroring maps white's K-side right ("K") to black's k-side ("k"),
    // and black's q-side right ("q") to white's Q-side ("Q")
    const out = mirrorFen("8/8/8/3p4/4P3/8/8/K6k w Kq d6 3 42");
    expect(out).toBe("k6K/8/8/4p3/3P4/8/8/8 b Qk d3 3 42");
  });

  it("mirrors en-passant target squares", () => {
    const out = mirrorFen("8/8/8/3pP3/8/8/8/K6k w - d6 0 1");
    expect(out).toContain(" d3 ");
  });
});

describe("model catalogue", () => {
  it("pins model weights to commits and integrity hashes", () => {
    for (const m of MAIA_MODELS) {
      // raw.githubusercontent.com/<owner>/<repo>/<40-hex sha>/...
      expect(m.url).toMatch(/^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/[0-9a-f]{40}\//);
      expect(m.expectedSha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("keeps the elo conditioning range documented", () => {
    expect(MAIA_MIN_ELO).toBeLessThan(MAIA_MAX_ELO);
  });
});
