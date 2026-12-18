// Quick Elo scan: a deliberately lightweight engine-only pass over a player's
// recent games (shallow depth, small time cap, opening plies skipped) that
// estimates playing strength and runs the fair-play heuristics — a sweet spot
// between a 5-second skim and a full deep analysis.
import { Chess } from "chess.js";
import { parseGame, parseTimeControl, resultFor, userColor, type GameMeta, type ParsedGame } from "./games";
import { clampCp, moveAccuracy, phaseOf } from "./analysis";
import type { EngineLine, UciEngine } from "./stockfish";
import { maia } from "./maia";
import { aggregateFair, fairPlay, type FairPlay, type MoveFlag, type SuspicionMove } from "./fairplay";
import { eloFromAcpl, eloFromErrRate } from "./calib";

/** First plies are skipped: book moves neither inform strength nor look suspicious. */
export const SCAN_SKIP_PLIES = 10;
/** Games shorter than this are ignored — too few moves after the skip to say anything. */
export const MIN_GAME_PLY = 24;

export const SCAN_PRESET = { id: "scan", depth: 10, maxMs: 400, multipv: 2 } as const;

export interface ScanMove extends SuspicionMove {
  uci: string;
  cpLoss: number;
  acc: number;
  wpBefore: number;
  wpAfter: number;
  lowTime?: boolean;
}

export interface PlayerScan {
  moves: number;
  acc: number;
  acpl: number;
  errRate: number;
  /** Per-game strength estimate — only when the sample is big enough to be useful. */
  estElo?: number;
  fair: FairPlay;
}

export interface ScanGame {
  id: string;
  opponent: string;
  oppRating: number;
  myColor: "w" | "b";
  myRating: number;
  result: "win" | "loss" | "draw";
  timeClass: string;
  endTime: number;
  plies: number;
  /** Both players' moves from SCAN_SKIP_PLIES on (fair play looks at both sides). */
  moves: ScanMove[];
  user: PlayerScan;
  opp: PlayerScan;
}

export interface ScanElo {
  elo: number;
  low: number;
  high: number;
  acplElo: number;
  errElo: number;
  acpl: number;
  errRate: number;
  accuracy: number;
  moves: number;
  games: number;
  avgRating: number;
  /** estimate − actual rating: positive means the play looks stronger than the number. */
  vsRating: number;
}

export interface ScanFlagRef extends MoveFlag {
  gameId: string;
  opponent: string;
  moveNo: string;
  mine: boolean;
}

export interface ScanResult {
  username: string;
  createdAt: number;
  engineId: string;
  engineName: string;
  depth: number;
  humanModel: boolean;
  elo: ScanElo;
  games: ScanGame[];
  fair: FairPlay;
  oppFair: FairPlay | null;
  flags: ScanFlagRef[];
}

export const moveNo = (ply: number, color: "w" | "b") => `${Math.floor(ply / 2) + 1}${color === "w" ? "." : "…"}`;

interface PosData {
  lines?: EngineLine[];
  terminal?: "mate" | "stalemate" | "draw";
  maiaP?: number;
}

export interface ScanGameInput {
  meta: GameMeta;
  parsed: ParsedGame;
}

export interface ScanDeps {
  engine: UciEngine;
  useMaia: boolean;
  signal: AbortSignal;
  onProgress: (gameIdx: number, games: number, posFrac: number, label: string) => void;
}

/** Engine-only quick pass over one game: returns both players' scanned moves. */
async function scanOne(
  meta: GameMeta,
  parsed: ParsedGame,
  myColor: "w" | "b",
  engine: UciEngine,
  useMaia: boolean,
  signal: AbortSignal,
  onPos: (frac: number) => void,
): Promise<ScanGame> {
  const n = parsed.moves.length;

  // clocks: tracked from ply 0 even though analysis starts later
  const { base, inc } = parseTimeControl(meta.timeControl);
  const prevClock: Record<"w" | "b", number> = { w: base, b: base };
  const lowThreshold = base ? Math.min(30, Math.max(8, base * 0.12)) : 0;
  const clockInfo: { timeSpent?: number; lowTime?: boolean }[] = [];
  for (const mv of parsed.moves) {
    if (mv.clock !== undefined && base) {
      const timeSpent = Math.max(0, prevClock[mv.color] - mv.clock + inc);
      prevClock[mv.color] = mv.clock;
      clockInfo.push({ timeSpent, lowTime: mv.clock <= lowThreshold });
    } else clockInfo.push({});
  }

  const positions: PosData[] = [];
  const span = Math.max(1, n - SCAN_SKIP_PLIES + 1);
  for (let i = SCAN_SKIP_PLIES; i <= n; i++) {
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    const fen = parsed.fens[i];
    const chess = new Chess(fen);
    onPos((i - SCAN_SKIP_PLIES + 1) / span);
    if (chess.isCheckmate()) {
      positions.push({ terminal: "mate" });
      continue;
    }
    if (chess.isStalemate() || chess.isInsufficientMaterial()) {
      positions.push({ terminal: chess.isStalemate() ? "stalemate" : "draw" });
      continue;
    }
    const r = await engine.analyze(fen, { depth: SCAN_PRESET.depth, maxMs: SCAN_PRESET.maxMs, multipv: SCAN_PRESET.multipv, signal });
    if (r.aborted || signal.aborted) throw new DOMException("Aborted", "AbortError");
    const data: PosData = { lines: r.lines.map((l) => ({ ...l, pv: l.pv.slice(0, 4), wdl: undefined, nps: undefined })) };

    if (useMaia && i < n && maia.status === "ready") {
      const mv = parsed.moves[i];
      const selfElo = mv.color === "w" ? meta.white.rating : meta.black.rating;
      const oppoElo = mv.color === "w" ? meta.black.rating : meta.white.rating;
      try {
        const preds = await maia.predict(fen, [selfElo], oppoElo, parsed.fens.slice(Math.max(0, i - 7), i + 1));
        const top = preds[0];
        data.maiaP = top.moves.find((m) => m.uci === mv.uci)?.p ?? 0.002;
      } catch (e) {
        if (e instanceof DOMException) throw e;
        console.warn("Maia failed during scan", e);
      }
    }
    positions.push(data);
  }

  const moves: ScanMove[] = [];
  for (let i = SCAN_SKIP_PLIES; i < n; i++) {
    const pos = positions[i - SCAN_SKIP_PLIES];
    const next = positions[i - SCAN_SKIP_PLIES + 1];
    if (!pos || !next || !pos.lines) continue;
    const mv = parsed.moves[i];
    const best = pos.lines[0];
    const bestWp = best?.wp ?? 50;
    const playedLine = pos.lines.find((l) => l.uci === mv.uci);

    let wpAfter: number;
    let cpAfterMover: number;
    if (playedLine) {
      wpAfter = playedLine.wp;
      cpAfterMover = clampCp(playedLine.cp, playedLine.mate);
    } else if (next.terminal === "mate") {
      wpAfter = 100;
      cpAfterMover = 1000;
    } else if (next.terminal) {
      wpAfter = 50;
      cpAfterMover = 0;
    } else if (next.lines?.[0]) {
      wpAfter = 100 - next.lines[0].wp;
      cpAfterMover = -clampCp(next.lines[0].cp, next.lines[0].mate);
    } else continue;

    const isTop = !!best && best.uci === mv.uci;
    const loss = isTop ? 0 : Math.max(0, bestWp - wpAfter);
    const cpBest = best ? clampCp(best.cp, best.mate) : 0;
    const cpLoss = isTop ? 0 : Math.max(0, Math.min(1000, cpBest - cpAfterMover));
    const second = pos.lines[1];
    moves.push({
      ply: i,
      color: mv.color,
      san: mv.san,
      uci: mv.uci,
      isBest: isTop,
      loss,
      cpLoss,
      acc: moveAccuracy(loss),
      wpBefore: bestWp,
      wpAfter,
      gapToSecond: second && best ? best.wp - second.wp : undefined,
      maiaP: pos.maiaP,
      timeSpent: clockInfo[i]?.timeSpent,
      lowTime: clockInfo[i]?.lowTime,
      phase: phaseOf(mv.fenBefore, i),
    });
  }

  const myMoves = moves.filter((m) => m.color === myColor);
  const oppMoves = moves.filter((m) => m.color !== myColor);
  const side = myColor === "w" ? meta.white : meta.black;
  const other = myColor === "w" ? meta.black : meta.white;

  const stats = (ms: ScanMove[]) => ({
    moves: ms.length,
    acc: ms.length ? ms.reduce((s, m) => s + m.acc, 0) / ms.length : 0,
    acpl: ms.length ? ms.reduce((s, m) => s + m.cpLoss, 0) / ms.length : 0,
    errRate: ms.length ? ms.filter((m) => m.loss >= 10).length / ms.length : 0,
  });
  const u = stats(myMoves);
  const o = stats(oppMoves);
  const estElo = u.moves >= 8 ? Math.round(0.6 * eloFromAcpl(u.acpl) + 0.4 * eloFromErrRate(u.errRate)) : undefined;

  // the fast-move signal only makes sense with a real clock to think against
  const useTime = base >= 180;
  const fair = fairPlay(myMoves, { rating: side.rating, hasMaia: myMoves.some((m) => m.maiaP !== undefined), useTime });
  const oppFair = fairPlay(oppMoves, { rating: other.rating, hasMaia: oppMoves.some((m) => m.maiaP !== undefined), useTime });

  return {
    id: meta.id,
    opponent: other.username,
    oppRating: other.rating,
    myColor,
    myRating: side.rating,
    result: resultFor(meta, myColor),
    timeClass: meta.timeClass,
    endTime: meta.endTime,
    plies: n,
    moves,
    user: { ...u, estElo, fair },
    opp: { ...o, fair: oppFair },
  };
}

/** Run the quick scan over several recent games and aggregate everything. */
export async function scanRecentGames(username: string, inputs: ScanGameInput[], deps: ScanDeps): Promise<ScanResult> {
  const u = username.toLowerCase();
  const games: ScanGame[] = [];
  const userFairs: FairPlay[] = [];
  const oppFairs: FairPlay[] = [];

  for (let g = 0; g < inputs.length; g++) {
    if (deps.signal.aborted) throw new DOMException("Aborted", "AbortError");
    const { meta, parsed } = inputs[g];
    const color = userColor(meta, u);
    if (!color) continue;
    const label = `${meta.white.username} vs ${meta.black.username}`;
    deps.onProgress(g, inputs.length, 0, label);
    const sg = await scanOne(meta, parsed, color, deps.engine, deps.useMaia, deps.signal, (frac) =>
      deps.onProgress(g, inputs.length, frac, label),
    );
    games.push(sg);
    userFairs.push(sg.user.fair);
    oppFairs.push(sg.opp.fair);
  }
  if (!games.length) throw new Error("No scannable games in this sample — load more games and try again.");

  // pooled strength estimate from the user's moves
  const allMine: ScanMove[] = [];
  for (const g of games) for (const m of g.moves) if (m.color === g.myColor) allMine.push(m);
  const acpl = allMine.length ? allMine.reduce((s, m) => s + m.cpLoss, 0) / allMine.length : 0;
  const errRate = allMine.length ? allMine.filter((m) => m.loss >= 10).length / allMine.length : 0;
  const accuracy = allMine.length ? allMine.reduce((s, m) => s + m.acc, 0) / allMine.length : 0;
  const acplElo = eloFromAcpl(acpl);
  const errElo = eloFromErrRate(errRate);
  const elo = Math.round(0.6 * acplElo + 0.4 * errElo);

  // spread from per-game estimates → honest range
  const perGame = games.map((g) => g.user.estElo).filter((x): x is number => x !== undefined);
  let margin: number;
  if (perGame.length >= 3) {
    const mean = perGame.reduce((s, x) => s + x, 0) / perGame.length;
    const sd = Math.sqrt(perGame.reduce((s, x) => s + (x - mean) ** 2, 0) / perGame.length);
    margin = Math.max(110, Math.min(320, (1.645 * sd) / Math.sqrt(perGame.length)));
  } else margin = 300;

  const avgRating = Math.round(games.reduce((s, g) => s + g.myRating, 0) / games.length);

  const fair = aggregateFair(userFairs)!;
  const oppFair = aggregateFair(oppFairs);

  const flags: ScanFlagRef[] = [];
  for (const g of games) {
    for (const f of g.user.fair.flags)
      flags.push({ ...f, gameId: g.id, opponent: g.opponent, moveNo: moveNo(f.ply, f.color), mine: true });
    for (const f of g.opp.fair.flags)
      flags.push({ ...f, gameId: g.id, opponent: g.opponent, moveNo: moveNo(f.ply, f.color), mine: false });
  }
  flags.sort((a, b) => b.score - a.score);

  return {
    username,
    createdAt: Date.now(),
    engineId: deps.engine.spec.id,
    engineName: deps.engine.spec.name,
    depth: SCAN_PRESET.depth,
    humanModel: games.some((g) => g.user.fair.hasMaia),
    elo: {
      elo,
      low: Math.max(400, elo - Math.round(margin)),
      high: Math.min(3200, elo + Math.round(margin)),
      acplElo,
      errElo,
      acpl,
      errRate,
      accuracy,
      moves: allMine.length,
      games: games.length,
      avgRating,
      vsRating: elo - avgRating,
    },
    games,
    fair,
    oppFair,
    flags,
  };
}

/** Candidates for the scan: long enough games the user actually played. */
export function scanCandidates(metas: GameMeta[], username: string, limit: number): ScanGameInput[] {
  const u = username.toLowerCase();
  const out: ScanGameInput[] = [];
  for (const meta of metas) {
    if (out.length >= limit) break;
    if (!userColor(meta, u)) continue;
    const parsed = parseGame(meta);
    if (!parsed || parsed.moves.length < MIN_GAME_PLY) continue;
    out.push({ meta, parsed });
  }
  return out;
}
