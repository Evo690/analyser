// Maia-3 human move predictions, running locally with ONNX Runtime Web (WASM).
import { Chess } from "chess.js";
import MOVES from "../data/maiaMoves.json";

const ORT_BASE = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.23.0/dist/";
const CACHE_NAME = "prism-models-v2";
export const MAIA_MIN_ELO = 600;
export const MAIA_MAX_ELO = 2600;

export const MAIA_MODELS = [
  {
    id: "maia3-5m",
    name: "Maia-3 5M · Fast",
    sizeMB: 21,
    history: 8,
    url: "https://raw.githubusercontent.com/ryan-senn/clm-maia3-onnx/main/maia3-5m.onnx",
    note: "Smaller download, eight-position context. Model file is shared under AGPL-3.0.",
  },
  {
    id: "maia3-23m",
    name: "Maia-3 23M · Balanced",
    sizeMB: 46,
    history: 1,
    url: "https://raw.githubusercontent.com/CSSLab/maia-platform-frontend/main/public/maia3/maia3_simplified.onnx",
    note: "Current Prism model. Stronger predictions; uses the current position only.",
  },
] as const;

export type MaiaModelId = (typeof MAIA_MODELS)[number]["id"];
export const DEFAULT_MAIA_MODEL: MaiaModelId = "maia3-23m";

const MOVE_INDEX = new Map<string, number>();
(MOVES as string[]).forEach((m, i) => MOVE_INDEX.set(m, i));

const PIECES = ["P", "N", "B", "R", "Q", "K", "p", "n", "b", "r", "q", "k"];
const swapCase = (c: string) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase());
const mirrorSquare = (sq: string) => sq[0] + (9 - parseInt(sq[1])).toString();

export function mirrorUci(uci: string) {
  return mirrorSquare(uci.slice(0, 2)) + mirrorSquare(uci.slice(2, 4)) + uci.slice(4);
}

function mirrorFen(fen: string) {
  const [pos, color, castle, ep, half, full] = fen.split(" ");
  const ranks = pos.split("/").reverse().map((r) => [...r].map((c) => (/[a-zA-Z]/.test(c) ? swapCase(c) : c)).join(""));
  let cr = "";
  for (const c of ["K", "Q", "k", "q"]) if (castle.includes(c)) cr += swapCase(c);
  const order = "KQkq";
  cr = [...cr].sort((a, b) => order.indexOf(a) - order.indexOf(b)).join("") || "-";
  return [ranks.join("/"), color === "w" ? "b" : "w", cr, ep !== "-" ? mirrorSquare(ep) : "-", half, full].join(" ");
}

function boardTokens(fen: string) {
  const canonical = fen.split(" ")[1] === "b" ? mirrorFen(fen) : fen;
  const rows = canonical.split(" ")[0].split("/");
  const tokens = new Float32Array(64 * 12);
  for (let rank = 0; rank < 8; rank++) {
    const row = 7 - rank;
    let file = 0;
    for (const ch of rows[rank]) {
      const n = parseInt(ch);
      if (Number.isNaN(n)) {
        const pi = PIECES.indexOf(ch);
        if (pi >= 0) tokens[(row * 8 + file) * 12 + pi] = 1;
        file++;
      } else file += n;
    }
  }
  return tokens;
}

function historyTokens(fens: string[], historyLength: number) {
  const inputs = fens.length ? fens.slice(-historyLength) : [];
  if (!inputs.length) throw new Error("Maia needs a valid position");
  while (inputs.length < historyLength) inputs.unshift(inputs[0]);
  const out = new Float32Array(64 * 12 * historyLength);
  inputs.forEach((fen, h) => {
    const board = boardTokens(fen);
    for (let sq = 0; sq < 64; sq++) out.set(board.subarray(sq * 12, sq * 12 + 12), sq * 12 * historyLength + h * 12);
  });
  return out;
}

export interface MaiaMove {
  uci: string;
  p: number;
}
export interface MaiaPrediction {
  elo: number;
  moves: MaiaMove[];
  winStm: number;
  wdl: [number, number, number];
}
export type MaiaStatus = "idle" | "downloading" | "loading" | "ready" | "error";
type OrtModule = any; // eslint-disable-line @typescript-eslint/no-explicit-any

class MaiaEngine {
  status: MaiaStatus = "idle";
  progress = 0;
  error = "";
  loadedModelId: MaiaModelId | null = null;
  statusModelId: MaiaModelId | null = null;
  private ort: OrtModule = null;
  private session: any = null; // eslint-disable-line @typescript-eslint/no-explicit-any
  private chain: Promise<unknown> = Promise.resolve();
  private cache = new Map<string, MaiaPrediction[]>();
  private loading: Promise<void> | null = null;
  private loadingModelId: MaiaModelId | null = null;
  private generation = 0;
  private subs = new Set<() => void>();

  subscribe(fn: () => void) {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }
  private set(p: Partial<Pick<MaiaEngine, "status" | "progress" | "error" | "loadedModelId" | "statusModelId">>) {
    Object.assign(this, p);
    this.subs.forEach((f) => f());
  }

  private async fetchModel(modelId: MaiaModelId, generation: number): Promise<ArrayBuffer> {
    const spec = MAIA_MODELS.find((m) => m.id === modelId)!;
    let cache: Cache | null = null;
    try {
      if ("caches" in self) cache = await caches.open(CACHE_NAME);
    } catch {
      cache = null;
    }
    if (cache) {
      const hit = await cache.match(spec.url);
      if (hit) {
        const buf = await hit.arrayBuffer();
        if (buf.byteLength > 10_000_000) return buf;
      }
    }
    const res = await fetch(spec.url);
    if (!res.ok || !res.body) throw new Error(`Model download failed (${res.status})`);
    const total = Number(res.headers.get("content-length")) || spec.sizeMB * 1024 * 1024;
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.length;
      if (generation === this.generation) this.set({ status: "downloading", progress: Math.min(0.99, loaded / total) });
    }
    const out = new Uint8Array(loaded);
    let pos = 0;
    for (const c of chunks) { out.set(c, pos); pos += c.length; }
    if (cache) {
      try { await cache.put(spec.url, new Response(out.slice().buffer, { headers: { "content-type": "application/octet-stream" } })); }
      catch { /* browser storage quota — keep running without a cache */ }
    }
    return out.buffer;
  }

  async isCached(modelId: MaiaModelId = DEFAULT_MAIA_MODEL): Promise<boolean> {
    try {
      if (!("caches" in self)) return false;
      const cache = await caches.open(CACHE_NAME);
      const hit = await cache.match(MAIA_MODELS.find((m) => m.id === modelId)!.url);
      return !!hit && (await hit.arrayBuffer()).byteLength > 10_000_000;
    } catch { return false; }
  }

  load(modelId: MaiaModelId = DEFAULT_MAIA_MODEL): Promise<void> {
    if (this.status === "ready" && this.loadedModelId === modelId) return Promise.resolve();
    if (this.loading && this.loadingModelId === modelId) return this.loading;
    const generation = ++this.generation;
    this.loadingModelId = modelId;
    this.set({ status: "loading", progress: 0, error: "", statusModelId: modelId });
    const task = (async () => {
      let nextSession: any;
      try {
        const [ort, buf] = await Promise.all([
          import(/* @vite-ignore */ ORT_BASE + "ort.wasm.min.mjs"),
          this.fetchModel(modelId, generation),
        ]);
        if (generation !== this.generation) return;
        this.ort = ort;
        ort.env.wasm.wasmPaths = ORT_BASE;
        ort.env.wasm.numThreads = 1;
        this.set({ status: "loading", progress: 1 });
        try {
          ort.env.wasm.proxy = true;
          nextSession = await ort.InferenceSession.create(new Uint8Array(buf), { executionProviders: ["wasm"] });
        } catch (e) {
          console.warn("ORT proxy worker unavailable, falling back to main thread", e);
          ort.env.wasm.proxy = false;
          nextSession = await ort.InferenceSession.create(new Uint8Array(buf), { executionProviders: ["wasm"] });
        }
        if (generation !== this.generation) {
          await nextSession.release?.();
          return;
        }
        await this.session?.release?.();
        this.session = nextSession;
        this.cache.clear();
        this.set({ status: "ready", progress: 1, loadedModelId: modelId });
      } catch (e) {
        if (generation === this.generation) {
          this.set({ status: "error", error: e instanceof Error ? e.message : String(e) });
          throw e;
        }
      } finally {
        if (generation === this.generation) {
          this.loading = null;
          this.loadingModelId = null;
        }
      }
    })();
    this.loading = task;
    return task;
  }

  /** Predict move distributions. Optional history enables Maia-3's 5M history-aware model. */
  predict(fen: string, selfElos: number[], oppoElo: number, historyFens: string[] = [fen], modelId: MaiaModelId = this.loadedModelId ?? DEFAULT_MAIA_MODEL): Promise<MaiaPrediction[]> {
    const clamp = (x: number) => Math.round(Math.min(MAIA_MAX_ELO, Math.max(MAIA_MIN_ELO, x)));
    const elos = selfElos.map(clamp);
    const oppo = clamp(oppoElo);
    const spec = MAIA_MODELS.find((m) => m.id === modelId)!;
    const usedHistory = spec.history === 1 ? [fen] : historyFens.slice(-spec.history);
    const key = `${modelId}|${usedHistory.map((x) => x.split(" ").slice(0, 4).join(" ")).join(";")}|${elos.join(",")}|${oppo}`;
    const hit = this.cache.get(key);
    if (hit) return Promise.resolve(hit);
    const job = () => this.infer(fen, elos, oppo, usedHistory, modelId).then((r) => {
      if (this.cache.size > 4000) this.cache.clear();
      this.cache.set(key, r);
      return r;
    });
    const p = this.chain.then(job, job);
    this.chain = p.catch(() => undefined);
    return p;
  }

  private async infer(fen: string, elos: number[], oppo: number, historyFens: string[], modelId: MaiaModelId): Promise<MaiaPrediction[]> {
    if (!this.session || this.loadedModelId !== modelId) throw new Error("Selected Maia model is not loaded");
    const black = fen.split(" ")[1] === "b";
    const canonical = black ? mirrorFen(fen) : fen;
    const chess = new Chess(canonical);
    const legal: { idx: number; uci: string }[] = [];
    for (const m of chess.moves({ verbose: true })) {
      const uci = m.from + m.to + (m.promotion || "");
      const idx = MOVE_INDEX.get(uci);
      if (idx !== undefined) legal.push({ idx, uci });
    }
    const spec = MAIA_MODELS.find((m) => m.id === modelId)!;
    const tokens = historyTokens(historyFens, spec.history);
    const width = 12 * spec.history;
    const B = elos.length;
    const all = new Float32Array(B * 64 * width);
    for (let b = 0; b < B; b++) all.set(tokens, b * 64 * width);
    const { Tensor } = this.ort;
    const out = await this.session.run({
      tokens: new Tensor("float32", all, [B, 64, width]),
      self_elo: new Tensor("float32", Float32Array.from(elos), [B]),
      oppo_elo: new Tensor("float32", Float32Array.from(elos.map(() => oppo)), [B]),
    });
    const lm = out.logits_move.data as Float32Array;
    const lv = out.logits_value.data as Float32Array;
    const res: MaiaPrediction[] = [];
    for (let b = 0; b < B; b++) {
      const off = b * 4352;
      let max = -Infinity;
      for (const l of legal) max = Math.max(max, lm[off + l.idx]);
      let sum = 0;
      const ex = legal.map((l) => {
        const e = Math.exp(lm[off + l.idx] - max);
        sum += e;
        return e;
      });
      const moves = legal.map((l, i) => ({ uci: black ? mirrorUci(l.uci) : l.uci, p: ex[i] / sum })).sort((a, c) => c.p - a.p);
      const L = lv[b * 3], D = lv[b * 3 + 1], W = lv[b * 3 + 2];
      const mx = Math.max(L, D, W);
      const eL = Math.exp(L - mx), eD = Math.exp(D - mx), eW = Math.exp(W - mx);
      const s = eL + eD + eW;
      res.push({ elo: elos[b], moves, winStm: ((eW + 0.5 * eD) / s) * 100, wdl: [eW / s, eD / s, eL / s] });
    }
    return res;
  }
}

export const maia = new MaiaEngine();
