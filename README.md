# Prism — chess analyser

A 100% local chess analysis app for chess.com games. Everything — engines, human
models, scans — runs in your browser; nothing is uploaded.

## Features

- **Full-game review** — Stockfish (lite/full NNUE builds, depth presets) grades every
  move by win-probability loss: brilliancy, great moves, mistakes, blunders and a
  tactical error taxonomy. The Maia-3 human model adds position difficulty, natural
  mistakes vs. out-of-character lapses, hard finds, traps and a rating fingerprint.
- **Elo scan & fair play** (new) — a quick engine-only pass over your latest games
  (depth 10, opening plies skipped) that sits between a skim and a full analysis:
  - estimates your strength from mean centipawn loss and serious-error rate through
    calibrated log-linear curves, reported with an honest range;
  - flags moves that don't look human — engine-perfect play in critical positions,
    instant answers, and moves almost no one at your rating plays — in both your
    games and your opponents', with clickable flags that jump to the position.
- **Profile aggregation** — accuracy trends, openings, phases, clock habits, error
  leaks, splits and cross-game Maia fingerprint.
- **Analysis lab** — import any FEN/PGN and explore with live engine + human lens.

## Model choices

- **Engines:** Stockfish 17.1 / 18 / 19, lite and full NNUE (6 builds).
- **Human models:** Maia-3 Standard (45 MB, single position) or Maia-3 Fast 5M
  (21 MB, sees the last 8 positions — smaller and quicker).
- **Depth presets:** Quick / Standard / Deep (plus internal Elo-scan preset).

Weights download once and are cached by the browser (Cache API / IndexedDB).

## Development

```sh
npm install
npm run dev      # vite dev server
npm run build    # single-file production build (dist/index.html)
```

Stockfish (GPL-3.0) · Maia-3 by CSSLab, University of Toronto (AGPL-3.0) ·
ONNX Runtime Web · chess.js — not affiliated with chess.com.
