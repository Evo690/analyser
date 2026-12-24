import { Chess } from "chess.js";

const API = "https://api.chess.com/pub";

export type TimeClass = "bullet" | "blitz" | "rapid" | "daily";
export type Result = "1-0" | "0-1" | "1/2-1/2" | "*";

export interface Side {
  username: string;
  rating: number;
  result: string;
}

export interface GameMeta {
  id: string;
  url: string;
  pgn: string;
  timeControl: string;
  timeClass: TimeClass;
  endTime: number;
  rated: boolean;
  white: Side;
  black: Side;
  result: Result;
  termination: string;
  eco?: string;
  opening?: string;
  family?: string;
  accuracies?: { white: number; black: number };
}

export interface ParsedMove {
  san: string;
  uci: string;
  from: string;
  to: string;
  color: "w" | "b";
  piece: string;
  captured?: string;
  promotion?: string;
  clock?: number;
  fenBefore: string;
  fenAfter: string;
}

export interface ParsedGame {
  meta: GameMeta;
  startFen: string;
  moves: ParsedMove[];
  fens: string[];
}

export interface Profile {
  username: string;
  name?: string;
  avatar?: string;
  title?: string;
  country?: string;
  followers?: number;
  joined?: number;
  url: string;
}

export interface Stats {
  bullet?: number;
  blitz?: number;
  rapid?: number;
  daily?: number;
}

async function getJson<T>(url: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new Error("Couldn't reach the chess.com API (network issue or blocked request). Check your connection and try again.");
  }
  if (res.status === 404) throw new Error("Player not found on chess.com");
  if (res.status === 429) throw new Error("chess.com rate limit reached — wait a few seconds and retry");
  if (!res.ok) throw new Error(`chess.com API error (${res.status})`);
  return res.json();
}

export async function fetchProfile(username: string): Promise<Profile> {
  const u = username.trim().toLowerCase();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = await getJson<any>(`${API}/player/${encodeURIComponent(u)}`);
  return {
    username: p.username ?? u,
    name: p.name,
    avatar: p.avatar,
    title: p.title,
    country: p.country ? String(p.country).split("/").pop() : undefined,
    followers: p.followers,
    joined: p.joined,
    url: p.url ?? `https://www.chess.com/member/${u}`,
  };
}

export async function fetchStats(username: string): Promise<Stats> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const s = await getJson<any>(`${API}/player/${encodeURIComponent(username.toLowerCase())}/stats`);
    return {
      bullet: s.chess_bullet?.last?.rating,
      blitz: s.chess_blitz?.last?.rating,
      rapid: s.chess_rapid?.last?.rating,
      daily: s.chess_daily?.last?.rating,
    };
  } catch {
    return {};
  }
}

export async function fetchArchives(username: string): Promise<string[]> {
  const r = await getJson<{ archives: string[] }>(`${API}/player/${encodeURIComponent(username.toLowerCase())}/games/archives`);
  return r.archives ?? [];
}

function tag(pgn: string, name: string): string | undefined {
  const m = pgn.match(new RegExp(`\\[${name}\\s+"([^"]*)"\\]`));
  return m?.[1];
}

const FAMILY_STOP = /\b(Defense|Defence|Opening|Game|Attack|Gambit|System|Countergambit|Variation)\b/;

export function openingFromPgn(pgn: string): { eco?: string; opening?: string; family?: string } {
  const eco = tag(pgn, "ECO");
  const url = tag(pgn, "ECOUrl");
  if (!url) return { eco };
  let slug = url.split("/").pop() ?? "";
  slug = slug.replace(/-\d+\.{1,3}.*$/, "").replace(/-/g, " ").replace(/\s+/g, " ").trim();
  const opening = slug || undefined;
  let family = opening;
  if (opening) {
    const m = opening.match(FAMILY_STOP);
    if (m && m.index !== undefined) {
      family = opening.slice(0, m.index + m[0].length);
      // "Queens Pawn Opening Accepted ..." etc.
    } else {
      family = opening.split(" ").slice(0, 3).join(" ");
    }
  }
  return { eco, opening, family };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toMeta(g: any): GameMeta | null {
  if (!g || g.rules !== "chess" || !g.pgn) return null;
  const w = g.white, b = g.black;
  const wr: string = w.result, br: string = b.result;
  let result: Result = "1/2-1/2";
  if (wr === "win") result = "1-0";
  else if (br === "win") result = "0-1";
  const termination = tag(g.pgn, "Termination") ?? "";
  const op = openingFromPgn(g.pgn);
  return {
    id: String(g.uuid ?? g.url),
    url: g.url,
    pgn: g.pgn,
    timeControl: g.time_control,
    timeClass: g.time_class,
    endTime: g.end_time,
    rated: !!g.rated,
    white: { username: w.username, rating: w.rating, result: wr },
    black: { username: b.username, rating: b.rating, result: br },
    result,
    termination,
    ...op,
    accuracies: g.accuracies ? { white: g.accuracies.white, black: g.accuracies.black } : undefined,
  };
}

export async function fetchMonth(url: string): Promise<GameMeta[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = await getJson<{ games: any[] }>(url);
  return (r.games ?? [])
    .map(toMeta)
    .filter((g): g is GameMeta => !!g)
    .sort((a, b) => b.endTime - a.endTime);
}

function parseClock(s: string): number {
  const parts = s.split(":").map(Number);
  let t = 0;
  for (const p of parts) t = t * 60 + p;
  return t;
}

export function parseTimeControl(tc: string): { base: number; inc: number } {
  if (!tc || tc.includes("/")) return { base: 0, inc: 0 };
  const [b, i] = tc.split("+");
  return { base: Number(b) || 0, inc: Number(i) || 0 };
}

export function parseGame(meta: GameMeta): ParsedGame | null {
  const startFen = tag(meta.pgn, "FEN") ?? "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  return parsePgnText(meta.pgn, meta, startFen);
}

export function parsePgnText(pgn: string, meta: GameMeta, startFen: string): ParsedGame | null {
  const body = pgn.replace(/^\s*\[[^\]]*\]\s*$/gm, "").trim();
  let chess: Chess;
  try {
    chess = new Chess(startFen);
  } catch {
    // e.g. a pasted PGN with a malformed [FEN] tag — report failure instead of crashing the app.
    return null;
  }
  const moves: ParsedMove[] = [];
  const fens = [chess.fen()];
  const re = /\{([^}]*)\}|\$\d+|\d+\.(?:\.\.)?|\(|\)|(1-0|0-1|1\/2-1\/2|\*)|([^\s{}()]+)/g;
  let m: RegExpExecArray | null;
  let depth = 0;
  while ((m = re.exec(body))) {
    if (m[0] === "(") depth++;
    else if (m[0] === ")") depth--;
    if (depth > 0) continue;
    if (m[1] !== undefined) {
      const clk = m[1].match(/\[%clk\s+([\d:.]+)\]/);
      if (clk && moves.length) moves[moves.length - 1].clock = parseClock(clk[1]);
      continue;
    }
    const san = m[3];
    if (!san) continue;
    try {
      const fenBefore = chess.fen();
      const mv = chess.move(san);
      moves.push({
        san: mv.san,
        uci: mv.from + mv.to + (mv.promotion ?? ""),
        from: mv.from,
        to: mv.to,
        color: mv.color,
        piece: mv.piece,
        captured: mv.captured,
        promotion: mv.promotion,
        fenBefore,
        fenAfter: chess.fen(),
      });
      fens.push(chess.fen());
    } catch {
      return moves.length ? { meta, startFen, moves, fens } : null;
    }
  }
  if (!moves.length) return null;
  return { meta, startFen, moves, fens };
}

export function userColor(meta: GameMeta, username: string): "w" | "b" | null {
  const u = username.toLowerCase();
  if (meta.white.username.toLowerCase() === u) return "w";
  if (meta.black.username.toLowerCase() === u) return "b";
  return null;
}

export function resultFor(meta: GameMeta, color: "w" | "b"): "win" | "loss" | "draw" {
  if (meta.result === "1/2-1/2" || meta.result === "*") return "draw";
  return (meta.result === "1-0") === (color === "w") ? "win" : "loss";
}

export function prettyTermination(meta: GameMeta): string {
  const r = meta.white.result === "win" ? meta.black.result : meta.white.result;
  const map: Record<string, string> = {
    checkmated: "checkmate",
    resigned: "resignation",
    timeout: "timeout",
    abandoned: "abandoned",
    agreed: "draw agreed",
    repetition: "repetition",
    stalemate: "stalemate",
    insufficient: "insufficient material",
    "50move": "50-move rule",
    timevsinsufficient: "timeout vs insufficient",
  };
  return map[r] ?? r;
}

/** Classify a time control the way chess.com does (base + 40×increment, in seconds). */
function timeClassFor(tc: string): TimeClass {
  if (tc.includes("/")) return "daily"; // multi-session ("1/259200") = daily
  const { base, inc } = parseTimeControl(tc);
  if (!base) return "rapid"; // unknown / no clock
  const est = base + 40 * inc;
  if (est < 180) return "bullet";
  if (est < 480) return "blitz";
  if (est < 1500) return "rapid";
  return "daily";
}

function endTimeFromPgn(pgn: string): number {
  const d = tag(pgn, "UTCDate");
  const t = tag(pgn, "UTCTime");
  if (d && t) {
    const ms = new Date(`${d.replace(/\./g, "-")}T${t}Z`).getTime();
    if (Number.isFinite(ms)) return Math.floor(ms / 1000);
  }
  return Date.now() / 1000;
}

/** Build a minimal GameMeta from raw PGN text pasted by the user. */
export function metaFromPgn(pgn: string): GameMeta {
  const white = tag(pgn, "White") ?? "White";
  const black = tag(pgn, "Black") ?? "Black";
  const res = (tag(pgn, "Result") as Result) ?? "*";
  const op = openingFromPgn(pgn);
  const timeControl = tag(pgn, "TimeControl") ?? "-";
  return {
    id: "pgn-" + Math.abs([...pgn].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)).toString(36),
    url: tag(pgn, "Link") ?? "",
    pgn,
    timeControl,
    timeClass: timeClassFor(timeControl),
    endTime: endTimeFromPgn(pgn),
    rated: false,
    white: { username: white, rating: Number(tag(pgn, "WhiteElo")) || 1500, result: res === "1-0" ? "win" : "" },
    black: { username: black, rating: Number(tag(pgn, "BlackElo")) || 1500, result: res === "0-1" ? "win" : "" },
    result: res,
    termination: tag(pgn, "Termination") ?? "",
    ...op,
  };
}
