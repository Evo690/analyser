import { Chess } from "chess.js";
import { parseTimeControl, type ParsedGame } from "./games";
import { type EngineLine, type UciEngine, scoreToWp } from "./stockfish";
import { maia, type MaiaModelId, type MaiaMove } from "./maia";

/* ───────────────────────────── types ───────────────────────────── */

export type MoveClass = "brilliant" | "great" | "best" | "excellent" | "good" | "inaccuracy" | "mistake" | "blunder";
export type ErrorKind = "hung" | "allowed-mate" | "missed-mate" | "missed-tactic" | "threw-win" | "positional";
export type Phase = "opening" | "middlegame" | "endgame";

export interface Preset {
  id: string;
  label: string;
  desc: string;
  depth: number;
  maxMs: number;
  multipv: number;
  fingerprint: boolean;
  trapScan: boolean;
}

export const PRESETS: Preset[] = [
  { id: "estimate", label: "Fast estimate", desc: "Depth 12 · 2 lines · engine-only, balanced for recent-game scans", depth: 12, maxMs: 280, multipv: 2, fingerprint: false, trapScan: false },
  { id: "quick", label: "Quick scan", desc: "Depth 12 · 2 lines · human model at your rating", depth: 12, maxMs: 600, multipv: 2, fingerprint: false, trapScan: false },
  { id: "standard", label: "Standard", desc: "Depth 16 · 3 lines · rating fingerprint", depth: 16, maxMs: 1800, multipv: 3, fingerprint: true, trapScan: false },
  { id: "deep", label: "Deep", desc: "Depth 20 · 5 lines · fingerprint + human-trap scan", depth: 20, maxMs: 5500, multipv: 5, fingerprint: true, trapScan: true },
];

export interface AnalysisSettings {
  engineId: string;
  presetId: string;
  maia: boolean;
  maiaModelId: MaiaModelId;
}

export const FP_ELOS = [1000, 1300, 1600, 1900, 2200, 2500];

export interface PositionEval {
  fen: string;
  terminal?: "mate" | "stalemate" | "draw";
  lines: EngineLine[];
  extra?: Record<string, number>;
  maia?: { elo: number; oppo: number; moves: MaiaMove[]; winStm: number; fp?: number[] };
}

export interface GameAnalysis {
  id: string;
  sig: string;
  engineId: string;
  engineName: string;
  presetId: string;
  depth: number;
  maia: boolean;
  positions: PositionEval[];
  createdAt: number;
}

export interface MoveReview {
  ply: number;
  color: "w" | "b";
  san: string;
  uci: string;
  cls: MoveClass;
  loss: number;
  cpLoss: number;
  acc: number;
  wpBefore: number;
  wpAfter: number;
  isBest: boolean;
  best?: { uci: string; san: string; wp: number };
  gapToSecond?: number;
  maiaP?: number;
  maiaRank?: number;
  maiaTop?: { uci: string; san: string; p: number };
  surprise?: number;
  fp?: number[];
  difficulty?: number;
  blunderProb?: number;
  natural?: boolean;
  lapse?: boolean;
  rareFind?: boolean;
  trap?: boolean;
  missed?: boolean;
  sacrifice?: boolean;
  kind?: ErrorKind;
  phase: Phase;
  clock?: number;
  timeSpent?: number;
  lowTime?: boolean;
  fast?: boolean;
  evalAfterWhite: number;
}

export interface PlayerSummary {
  color: "w" | "b";
  name: string;
  rating: number;
  moves: number;
  accuracy: number;
  acpl: number;
  avgLoss: number;
  counts: Record<MoveClass, number>;
  phase: Record<Phase, { acc: number; n: number } | null>;
  kinds: Record<ErrorKind, number>;
  maia?: {
    top1: number;
    engineMatch: number;
    avgSurprise: number;
    expectedLoss: number;
    fit?: { elo: number; ll: number }[];
    fitElo?: number;
    fitEdge?: "low" | "high";
    natural: number;
    lapse: number;
    rareFinds: number;
    trapsSet: number;
  };
  time?: { avgSpent: number; lowTimeMoves: number; lowTimeErrors: number; fastErrors: number; totalErrors: number };
}

export interface Review {
  moves: MoveReview[];
  w: PlayerSummary;
  b: PlayerSummary;
  evalWhite: number[];
  maiaWhite: (number | null)[];
}

/* ───────────────────────────── helpers ───────────────────────────── */

const VAL: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };

export function sanFromUci(fen: string, uci: string): string {
  try {
    const c = new Chess(fen);
    return c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
  } catch {
    return uci;
  }
}

export function pvToSan(fen: string, pv: string[], max = 10): string[] {
  const out: string[] = [];
  try {
    const c = new Chess(fen);
    for (const u of pv.slice(0, max)) out.push(c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san);
  } catch {
    /* stop at first illegal */
  }
  return out;
}

export function posEvalWhite(p: PositionEval): { wp: number; cp: number | null; mate: number | null } {
  const stm = p.fen.split(" ")[1];
  if (p.terminal === "mate") return { wp: stm === "w" ? 0 : 100, cp: null, mate: 0 };
  if (p.terminal) return { wp: 50, cp: 0, mate: null };
  const l = p.lines[0];
  if (!l) return { wp: 50, cp: 0, mate: null };
  const s = stm === "w" ? 1 : -1;
  return { wp: stm === "w" ? l.wp : 100 - l.wp, cp: l.cp === null ? null : l.cp * s, mate: l.mate === null ? null : l.mate * s };
}

export function fmtEval(cp: number | null, mate: number | null): string {
  if (mate !== null) return mate === 0 ? "#" : `${mate > 0 ? "" : "-"}M${Math.abs(mate)}`;
  if (cp === null) return "–";
  const v = cp / 100;
  return (v > 0 ? "+" : "") + v.toFixed(2);
}

function seeGain(c: Chess, sq: string, depth = 0): number {
  if (depth > 6) return 0;
  const caps = c.moves({ verbose: true }).filter((m) => m.to === sq && m.captured);
  if (!caps.length) return 0;
  caps.sort((a, b) => VAL[a.piece] - VAL[b.piece]);
  const m = caps[0];
  c.move(m);
  const gain = VAL[m.captured!] - seeGain(c, sq, depth + 1);
  c.undo();
  return Math.max(0, gain);
}

function maxThreat(c: Chess): number {
  const seen = new Set<string>();
  let best = 0;
  for (const m of c.moves({ verbose: true })) {
    if (m.captured && !seen.has(m.to)) {
      seen.add(m.to);
      best = Math.max(best, seeGain(c, m.to));
    }
  }
  return best;
}

function isSacrifice(fenBefore: string, uci: string): boolean {
  try {
    const c = new Chess(fenBefore);
    const mv = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    const gained = mv.captured ? VAL[mv.captured] : 0;
    return maxThreat(c) - gained >= 2;
  } catch {
    return false;
  }
}

function nonPawnMaterial(fen: string): number {
  let t = 0;
  for (const ch of fen.split(" ")[0].toLowerCase()) if ("nbrq".includes(ch)) t += VAL[ch];
  return t;
}

function phaseOf(fen: string, ply: number): Phase {
  const m = nonPawnMaterial(fen);
  if (m <= 26) return "endgame";
  if (ply < 20 && m >= 50) return "opening";
  return "middlegame";
}

export function moveAccuracy(loss: number): number {
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
}

function classify(loss: number, isTop: boolean): MoveClass {
  if (isTop || loss <= 0.5) return "best";
  if (loss <= 2) return "excellent";
  if (loss <= 5) return "good";
  if (loss <= 10) return "inaccuracy";
  if (loss <= 20) return "mistake";
  return "blunder";
}

const clampCp = (cp: number | null, mate: number | null) => (mate !== null ? (mate > 0 ? 1000 : -1000) : Math.max(-1000, Math.min(1000, cp ?? 0)));

function moveWp(pos: PositionEval, uci: string): number | undefined {
  const l = pos.lines.find((x) => x.uci === uci);
  if (l) return l.wp;
  return pos.extra?.[uci];
}

export function humanStats(pos: PositionEval): { difficulty: number; blunderProb: number; unknown: number } | null {
  if (!pos.maia || !pos.lines.length) return null;
  const best = pos.lines[0].wp;
  const known = [...pos.lines.map((l) => l.wp), ...Object.values(pos.extra ?? {})];
  const worst = Math.min(...known);
  let total = 0, exp = 0, bad = 0, unknown = 0;
  for (const m of pos.maia.moves) {
    total += m.p;
    let w = moveWp(pos, m.uci);
    if (w === undefined) {
      unknown += m.p;
      w = Math.max(0, worst - 2);
    }
    const loss = Math.max(0, best - w);
    exp += m.p * loss;
    if (loss >= 10) bad += m.p;
  }
  if (total <= 0) return null;
  return { difficulty: exp / total, blunderProb: bad / total, unknown: unknown / total };
}

/* ───────────────────────────── engine orchestration ───────────────────────────── */

const evalCache = new Map<string, EngineLine[]>();

export interface AnalyzeDeps {
  engine: UciEngine;
  preset: Preset;
  useMaia: boolean;
}

export async function analyzeGame(
  game: ParsedGame,
  settings: AnalysisSettings,
  deps: AnalyzeDeps,
  onProgress: (done: number, total: number, fen: string) => void,
  signal: AbortSignal,
): Promise<GameAnalysis> {
  const { engine, preset, useMaia } = deps;
  const n = game.moves.length;
  const positions: PositionEval[] = [];
  let depthReached = 0;

  for (let i = 0; i <= n; i++) {
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    const fen = game.fens[i];
    const chess = new Chess(fen);
    onProgress(i, n + 1, fen);
    if (chess.isCheckmate()) {
      positions.push({ fen, terminal: "mate", lines: [] });
      continue;
    }
    if (chess.isStalemate() || chess.isInsufficientMaterial()) {
      positions.push({ fen, terminal: chess.isStalemate() ? "stalemate" : "draw", lines: [] });
      continue;
    }
    const key = [engine.spec.id, preset.depth, preset.multipv, fen.split(" ").slice(0, 4).join(" ")].join("|");
    let lines = evalCache.get(key);
    if (!lines) {
      const r = await engine.analyze(fen, { depth: preset.depth, maxMs: preset.maxMs, multipv: preset.multipv, signal });
      if (r.aborted || signal.aborted) throw new DOMException("Aborted", "AbortError");
      lines = r.lines.map((l) => ({ ...l, pv: l.pv.slice(0, 10), wdl: undefined, nps: undefined }));
      if (evalCache.size > 20000) evalCache.clear();
      evalCache.set(key, lines);
    }
    depthReached = Math.max(depthReached, lines[0]?.depth ?? 0);
    const pos: PositionEval = { fen, lines };

    if (useMaia && i < n && maia.status === "ready") {
      const mv = game.moves[i];
      const selfElo = mv.color === "w" ? game.meta.white.rating : game.meta.black.rating;
      const oppoElo = mv.color === "w" ? game.meta.black.rating : game.meta.white.rating;
      const levels = [selfElo, ...(preset.fingerprint ? FP_ELOS : [])];
      try {
        const preds = await maia.predict(fen, levels, oppoElo, game.fens.slice(0, i + 1), settings.maiaModelId);
        const main = preds[0];
        pos.maia = {
          elo: main.elo,
          oppo: oppoElo,
          moves: main.moves.filter((m) => m.p >= 0.004).slice(0, 12),
          winStm: main.winStm,
          fp: preset.fingerprint ? preds.slice(1).map((p) => p.moves.find((m) => m.uci === mv.uci)?.p ?? 1e-4) : undefined,
        };
        if (preset.trapScan) {
          const missing = main.moves.filter((m) => m.p >= 0.04 && !lines!.some((l) => l.uci === m.uci)).slice(0, 4).map((m) => m.uci);
          if (missing.length) {
            const r = await engine.analyze(fen, {
              depth: Math.max(8, preset.depth - 5),
              maxMs: Math.round(preset.maxMs / 2),
              multipv: missing.length,
              searchmoves: missing,
              signal,
            });
            if (signal.aborted) throw new DOMException("Aborted", "AbortError");
            pos.extra = {};
            for (const l of r.lines) pos.extra[l.uci] = l.wp;
          }
        }
      } catch (e) {
        if (e instanceof DOMException) throw e;
        console.warn("Maia failed", e);
      }
    }
    positions.push(pos);
  }
  onProgress(n + 1, n + 1, game.fens[n]);
  return {
    id: game.meta.id,
    sig: analysisSig(settings),
    engineId: engine.spec.id,
    engineName: engine.spec.name,
    presetId: preset.id,
    depth: depthReached,
    maia: useMaia && positions.some((p) => p.maia),
    positions,
    createdAt: Date.now(),
  };
}

export function analysisSig(s: AnalysisSettings) {
  return `${s.engineId}|${s.presetId}|${s.maia ? `m:${s.maiaModelId}` : "-"}`;
}

/* ───────────────────────────── review builder ───────────────────────────── */

const emptyCounts = (): Record<MoveClass, number> => ({ brilliant: 0, great: 0, best: 0, excellent: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 });
const emptyKinds = (): Record<ErrorKind, number> => ({ hung: 0, "allowed-mate": 0, "missed-mate": 0, "missed-tactic": 0, "threw-win": 0, positional: 0 });

export function buildReview(game: ParsedGame, a: GameAnalysis): Review {
  const n = game.moves.length;
  const P = a.positions;
  const { base, inc } = parseTimeControl(game.meta.timeControl);
  const prevClock = { w: base, b: base };
  const lowThreshold = base ? Math.min(30, Math.max(8, base * 0.12)) : 0;
  const moves: MoveReview[] = [];

  for (let i = 0; i < n; i++) {
    const mv = game.moves[i];
    const pos = P[i];
    const next = P[i + 1];
    if (!pos || !next) break;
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
    } else if (next.lines[0]) {
      wpAfter = 100 - next.lines[0].wp;
      cpAfterMover = -clampCp(next.lines[0].cp, next.lines[0].mate);
    } else {
      wpAfter = bestWp;
      cpAfterMover = best ? clampCp(best.cp, best.mate) : 0;
    }
    const isTop = !!best && best.uci === mv.uci;
    const loss = isTop ? 0 : Math.max(0, bestWp - wpAfter);
    const cpBest = best ? clampCp(best.cp, best.mate) : 0;
    const cpLoss = isTop ? 0 : Math.max(0, Math.min(1000, cpBest - cpAfterMover));
    let cls = classify(loss, isTop);
    const second = pos.lines[1];
    const gapToSecond = second && best ? best.wp - second.wp : undefined;

    // human lens
    const hs = humanStats(pos);
    const mm = pos.maia?.moves ?? [];
    const rank = mm.findIndex((m) => m.uci === mv.uci);
    const maiaP = pos.maia ? (rank >= 0 ? mm[rank].p : 0.002) : undefined;
    const maiaTopM = mm[0];

    let sacrifice = false;
    if (isTop || loss < 1.5) {
      sacrifice = isSacrifice(mv.fenBefore, mv.uci);
      if (isTop && sacrifice && wpAfter >= 40 && bestWp < 96) cls = "brilliant";
      else if (isTop && gapToSecond !== undefined && gapToSecond >= 18 && bestWp > 25 && bestWp < 97 && (!mv.captured || VAL[mv.captured] < VAL[mv.piece] || mm.length === 0 || (maiaP ?? 1) < 0.6)) cls = "great";
    }

    const prev = moves[i - 1];
    const missed = !!prev && prev.loss >= 15 && loss >= 10;

    let kind: ErrorKind | undefined;
    if (loss >= 10) {
      const nb = next.lines[0];
      const bestSan = best ? sanFromUci(mv.fenBefore, best.uci) : "";
      let hung = false;
      if (nb && !next.terminal) {
        try {
          const c = new Chess(mv.fenAfter);
          const r = c.move({ from: nb.uci.slice(0, 2), to: nb.uci.slice(2, 4), promotion: nb.uci[4] });
          if (r.captured) hung = seeGain(new Chess(mv.fenAfter), r.to) >= 2;
        } catch {
          /* ignore */
        }
      }
      if (next.terminal === "mate" ? false : nb && nb.mate !== null && nb.mate > 0) kind = "allowed-mate";
      else if (best && best.mate !== null && best.mate > 0) kind = "missed-mate";
      else if (hung) kind = "hung";
      else if (bestWp >= 75 && wpAfter <= 58) kind = "threw-win";
      else if (/[x+#]/.test(bestSan)) kind = "missed-tactic";
      else kind = "positional";
    }

    // timing
    let timeSpent: number | undefined;
    let lowTime = false;
    if (mv.clock !== undefined && base) {
      timeSpent = Math.max(0, prevClock[mv.color] - mv.clock + inc);
      prevClock[mv.color] = mv.clock;
      lowTime = mv.clock <= lowThreshold;
    }
    const fast = timeSpent !== undefined && timeSpent < 1.2 && base >= 60;

    const ew = posEvalWhite(next).wp;
    const nextHs = next.maia ? humanStats(next) : null;
    const trap = !!nextHs && nextHs.blunderProb >= 0.3 && loss < 3;

    moves.push({
      ply: i,
      color: mv.color,
      san: mv.san,
      uci: mv.uci,
      cls,
      loss,
      cpLoss,
      acc: moveAccuracy(loss),
      wpBefore: bestWp,
      wpAfter,
      isBest: isTop,
      best: best ? { uci: best.uci, san: sanFromUci(mv.fenBefore, best.uci), wp: best.wp } : undefined,
      gapToSecond,
      maiaP,
      maiaRank: pos.maia ? rank : undefined,
      maiaTop: maiaTopM ? { uci: maiaTopM.uci, san: sanFromUci(mv.fenBefore, maiaTopM.uci), p: maiaTopM.p } : undefined,
      surprise: maiaP !== undefined ? -Math.log2(Math.max(maiaP, 1e-4)) : undefined,
      fp: pos.maia?.fp,
      difficulty: hs?.difficulty,
      blunderProb: hs?.blunderProb,
      natural: loss >= 10 && maiaP !== undefined ? maiaP >= 0.12 : undefined,
      lapse: loss >= 10 && maiaP !== undefined ? maiaP < 0.03 : undefined,
      rareFind: isTop && maiaP !== undefined && maiaP < 0.1 && (gapToSecond ?? 0) >= 6,
      trap,
      missed,
      sacrifice,
      kind,
      phase: phaseOf(mv.fenBefore, i),
      clock: mv.clock,
      timeSpent,
      lowTime,
      fast,
      evalAfterWhite: ew,
    });
  }

  const evalWhite = P.map((p) => posEvalWhite(p).wp);
  const maiaWhite = P.map((p) => {
    if (!p.maia) return null;
    return p.fen.split(" ")[1] === "w" ? p.maia.winStm : 100 - p.maia.winStm;
  });
  return {
    moves,
    w: summarize(game, moves, "w", a),
    b: summarize(game, moves, "b", a),
    evalWhite,
    maiaWhite,
  };
}

function summarize(game: ParsedGame, all: MoveReview[], color: "w" | "b", a: GameAnalysis): PlayerSummary {
  const ms = all.filter((m) => m.color === color);
  const side = color === "w" ? game.meta.white : game.meta.black;
  const counts = emptyCounts();
  const kinds = emptyKinds();
  for (const m of ms) {
    counts[m.cls]++;
    if (m.kind) kinds[m.kind]++;
  }
  const accs = ms.map((m) => m.acc);
  const mean = accs.length ? accs.reduce((x, y) => x + y, 0) / accs.length : 0;
  const harm = accs.length ? accs.length / accs.reduce((x, y) => x + 1 / Math.max(0.5, y), 0) : 0;
  const phase = {} as PlayerSummary["phase"];
  for (const ph of ["opening", "middlegame", "endgame"] as Phase[]) {
    const pm = ms.filter((m) => m.phase === ph);
    phase[ph] = pm.length ? { acc: pm.reduce((s, m) => s + m.acc, 0) / pm.length, n: pm.length } : null;
  }
  const summary: PlayerSummary = {
    color,
    name: side.username,
    rating: side.rating,
    moves: ms.length,
    accuracy: ms.length ? (mean + harm) / 2 : 0,
    acpl: ms.length ? ms.reduce((s, m) => s + m.cpLoss, 0) / ms.length : 0,
    avgLoss: ms.length ? ms.reduce((s, m) => s + m.loss, 0) / ms.length : 0,
    counts,
    phase,
    kinds,
  };

  const hm = ms.filter((m) => m.maiaP !== undefined);
  if (a.maia && hm.length) {
    const dm = ms.filter((m) => m.difficulty !== undefined);
    const fpMoves = ms.filter((m) => m.fp && m.fp.length === FP_ELOS.length);
    let fit: { elo: number; ll: number }[] | undefined;
    let fitElo: number | undefined;
    let fitEdge: "low" | "high" | undefined;
    if (fpMoves.length >= 8) {
      fit = FP_ELOS.map((elo, k) => ({ elo, ll: fpMoves.reduce((s, m) => s + Math.log(Math.max(1e-4, m.fp![k])), 0) / fpMoves.length }));
      const est = estimateElo(fit);
      fitElo = est.elo;
      fitEdge = est.edge;
    }
    summary.maia = {
      top1: hm.filter((m) => m.maiaRank === 0).length / hm.length,
      engineMatch: hm.filter((m) => m.isBest).length / hm.length,
      avgSurprise: hm.reduce((s, m) => s + (m.surprise ?? 0), 0) / hm.length,
      expectedLoss: dm.length ? dm.reduce((s, m) => s + (m.difficulty ?? 0), 0) / dm.length : 0,
      fit,
      fitElo,
      fitEdge,
      natural: ms.filter((m) => m.natural).length,
      lapse: ms.filter((m) => m.lapse).length,
      rareFinds: ms.filter((m) => m.rareFind).length,
      trapsSet: ms.filter((m) => m.trap).length,
    };
  }

  const tm = ms.filter((m) => m.timeSpent !== undefined);
  if (tm.length) {
    const errs = ms.filter((m) => m.loss >= 10);
    summary.time = {
      avgSpent: tm.reduce((s, m) => s + (m.timeSpent ?? 0), 0) / tm.length,
      lowTimeMoves: ms.filter((m) => m.lowTime).length,
      lowTimeErrors: errs.filter((m) => m.lowTime).length,
      fastErrors: errs.filter((m) => m.fast).length,
      totalErrors: errs.length,
    };
  }
  return summary;
}

export function estimateElo(fit: { elo: number; ll: number }[]): { elo: number; edge?: "low" | "high" } {
  let k = 0;
  fit.forEach((f, i) => {
    if (f.ll > fit[k].ll) k = i;
  });
  if (k === 0) return { elo: fit[0].elo, edge: "low" };
  if (k === fit.length - 1) return { elo: fit[k].elo, edge: "high" };
  const y0 = fit[k - 1].ll, y1 = fit[k].ll, y2 = fit[k + 1].ll;
  const h = fit[k].elo - fit[k - 1].elo;
  const denom = y2 - 2 * y1 + y0;
  if (denom >= 0) return { elo: fit[k].elo };
  const x = fit[k].elo - (h * (y2 - y0)) / (2 * denom);
  return { elo: Math.round(Math.max(fit[0].elo, Math.min(fit[fit.length - 1].elo, x))) };
}

export { scoreToWp };
