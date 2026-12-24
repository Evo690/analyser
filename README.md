# Prism · multi-model chess analysis

Prism reviews your chess.com games with **two models at once**:

- **Stockfish** (17.1 / 19, WASM) for ground truth — what the best move was and how much each decision cost.
- **Maia-3** (ONNX) for the human lens — what a player at a given rating would *actually* play, where they typically go wrong, and which rating your own habits resemble.

Everything runs **locally in your browser**: engines and model weights are downloaded once from their CDNs and cached, games are read from the public chess.com API, and nothing is ever uploaded.

## Features

- **Game review** — per-move grading (brilliant → blunder) on win-probability loss, an eval graph, engine lines, and a coach report with key moments, error taxonomy (`hung material`, `missed mate`, `threw away a win`, …) and phase/opening/time-trouble breakdowns.
- **Human lens** — Maia-3 move distributions at your rating and four reference ratings, plus derived signals: natural mistakes vs. out-of-character lapses, hard-to-find moves, position difficulty, and traps you set.
- **Rating fingerprint** — likelihood fit of your moves across Maia's 1000–2500 rating range, aggregated per game and across your whole profile.
- **Profile** — accuracy trends, opening splits (W/D/L + accuracy), color and time-control splits, leak analysis and auto-generated insights.
- **Batch analysis** — queue any selection of games with a preset (Fast estimate → Deep: depth 12–20, MultiPV 2–5, optional trap scan).
- **Recent-game tools** — recent-form Elo estimate and an experimental fair-play screen (engine-best moves that are very un-human).
- **Lab** — paste any FEN or PGN for ad-hoc analysis with live search and variations.
- **Library** — cached reviews and saved study positions, stored per-account in IndexedDB on this device.

## Getting started

```bash
npm install
npm run dev        # start the dev server
```

Other scripts:

| Script | Purpose |
| --- | --- |
| `npm run build` | Production build (single-file output in `dist/`) |
| `npm run preview` | Serve the production build |
| `npm run typecheck` | `tsc --noEmit` (strict mode) |
| `npm run lint` | ESLint |
| `npm test` | Vitest suite (unit tests for the analysis core) |
| `npm run test:watch` | Vitest in watch mode |

## Architecture

```
src/
  lib/
    games.ts       chess.com API client + PGN parser (moves, clocks, variations)
    stockfish.ts   UCI engine over a Web Worker; downloads, search, aborts
    maia.ts        Maia-3 ONNX runtime; pinned weights + SHA-256 integrity
    analysis.ts    orchestration: per-position evals, win-probability review builder
    insights.ts    per-game coach notes + profile aggregation
    elo.ts         recent-form performance estimate
    db.ts          IndexedDB persistence (cached analyses, study positions)
    store.ts       Zustand app store (queue, settings, engine/model lifecycle)
  components/      UI (board, review, profile, library, settings, charts)
  data/            Maia move vocabulary (4352 UCI moves)
```

Design notes:

- Engine searches and Maia inferences are serialized per resource and abortable; position evals are cached by FEN+settings.
- Maia weights are pinned to upstream commits and verified against embedded SHA-256 digests (see `NOTICE.md`).
- Stored analyses are keyed by account + game so two accounts can hold different reviews of the same game.

## Privacy

No account, no server, no tracking. Game data goes chess.com → your browser only. Model/engine downloads come from unpkg, jsDelivr and GitHub (see `NOTICE.md`). Analyses and study positions live in your browser's IndexedDB; clearing site data removes them.

## Development

CI (`.github/workflows/ci.yml`) runs typecheck, lint, tests and build on every push/PR. Keep new logic covered: the review builder, parsers and aggregators are pure functions and easy to test (`src/lib/*.test.ts`).

## Credits & licenses

Prism's source is MIT (see `LICENSE`). Stockfish is GPL-3.0; Maia-3 weights are AGPL-3.0; the cburnett piece set is GPL/BSD/CC-BY-SA. Full attribution and download details: [NOTICE.md](NOTICE.md). Not affiliated with chess.com.
