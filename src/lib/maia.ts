// Maia-3: a neural network trained on millions of human games that predicts the move a human
// of a given rating would play (plus a human-calibrated win probability).
// Runs fully in the browser through onnxruntime-web (WASM). Encoding follows the Maia platform.
import { Chess } from "chess.js";
import MOVES from "../data/maiaMoves.json";

const ORT_BASE = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.23.0/dist/";
const MODEL_URLS = [
  "https://raw.githubusercontent.com/CSSLab/maia-platform-frontend/main/public/maia3/maia3_simplified.onnx",
];
const MODEL_SIZE = 45683801;
const CACHE_NAME = "prism-models-v1";
export const MAIA_MIN_ELO = 600;
export const MAIA_MAX_ELO = 2600;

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
  const ranks = pos
    .split("/")
    .reverse()
    .map((r) => [...r].map((c) => (/[a-zA-Z]/.test(c) ? swapCase(c) : c)).join(""));
  let cr = "";
  for (const c of ["K", "Q", "k", "q"]) if (castle.includes(c)) cr += swapCase(c);
  const order = "KQkq";
  cr = [...cr].sort((a, b) => order.indexOf(a) - order.indexOf(b)).join("") || "-";
  return [ranks.join("/"), color === "w" ? "b" : "w", cr, ep !== "-" ? mirrorSquare(ep) : "-", half, full].join(" ");
}

function boardTokens(fen: string) {
  const rows = fen.split(" ")[0].split("/");
  const t = new Float32Array(64 * 12);
  for (let rank = 0; rank < 8; rank++) {
    const row = 7 - rank;
    let file = 0;
    for (const ch of rows[rank]) {
      const n = parseInt(ch);
      if (Number.isNaN(n)) {
        const pi = PIECES.indexOf(ch);
        if (pi >= 0) t[(row * 8 + file) * 12 + pi] = 1;
        file++;
      } else file += n;
    }
  }
  return t;
}

export interface MaiaMove {
  uci: string;
  p: number;
}
export interface MaiaPrediction {
  elo: number;
  moves: MaiaMove[]; // sorted desc by probability
  winStm: number; // mover's expected score 0-100
  wdl: [number, number, number]; // win, draw, loss for mover
}

export type MaiaStatus = "idle" | "downloading" | "loading" | "ready" | "error";

type OrtModule = any; // eslint-disable-line @typescript-eslint/no-explicit-any

class MaiaEngine {
  status: MaiaStatus = "idle";
  progress = 0;
  error = "";
  private ort: OrtModule = null;
  private session: any = null; // eslint-disable-line @typescript-eslint/no-explicit-any
  private chain: Promise<unknown> = Promise.resolve();
  private cache = new Map<string, MaiaPrediction[]>();
  private loading: Promise<void> | null = null;
  private subs = new Set<() => void>();

  subscribe(fn: () => void) {
    this.subs.add(fn);
    return () => {
      this.subs.delete(fn);
    };
  }
  private set(p: Partial<Pick<MaiaEngine, "status" | "progress" | "error">>) {
    Object.assign(this, p);
    this.subs.forEach((f) => f());
  }

  private async fetchModel(): Promise<ArrayBuffer> {
    let cache: Cache | null = null;
    try {
      if ("caches" in self) cache = await caches.open(CACHE_NAME);
    } catch {
      cache = null;
    }
    for (const url of MODEL_URLS) {
      if (cache) {
        const hit = await cache.match(url);
        if (hit) {
          const buf = await hit.arrayBuffer();
          if (buf.byteLength > 10_000_000) return buf;
        }
      }
    }
    this.set({ status: "downloading", progress: 0 });
    let lastErr: unknown;
    for (const url of MODEL_URLS) {
      try {
        const res = await fetch(url);
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        const total = Number(res.headers.get("content-length")) || MODEL_SIZE;
        const reader = res.body.getReader();
        const chunks: Uint8Array[] = [];
        let loaded = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          loaded += value.length;
          this.set({ progress: Math.min(0.99, loaded / total) });
        }
        const out = new Uint8Array(loaded);
        let pos = 0;
        for (const c of chunks) {
          out.set(c, pos);
          pos += c.length;
        }
        if (cache) {
          try {
            await cache.put(url, new Response(out.slice().buffer, { headers: { "content-type": "application/octet-stream" } }));
          } catch {
            /* quota — ignore */
          }
        }
        return out.buffer;
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error("Model download failed");
  }

  async isCached(): Promise<boolean> {
    try {
      if (!("caches" in self)) return false;
      const cache = await caches.open(CACHE_NAME);
      for (const url of MODEL_URLS) if (await cache.match(url)) return true;
    } catch {
      /* ignore */
    }
    return false;
  }

  load(): Promise<void> {
    if (this.status === "ready") return Promise.resolve();
    if (this.loading) return this.loading;
    this.loading = (async () => {
      try {
        this.set({ status: "loading", progress: 0, error: "" });
        const [ort, buf] = await Promise.all([
          import(/* @vite-ignore */ ORT_BASE + "ort.wasm.min.mjs"),
          this.fetchModel(),
        ]);
        this.ort = ort;
        ort.env.wasm.wasmPaths = ORT_BASE;
        ort.env.wasm.numThreads = 1;
        this.set({ status: "loading", progress: 1 });
        const bytes = new Uint8Array(buf);
        try {
          ort.env.wasm.proxy = true; // run inference in ORT's own worker, keeping the UI thread free
          this.session = await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"] });
        } catch (e) {
          console.warn("ORT proxy worker unavailable, falling back to main thread", e);
          ort.env.wasm.proxy = false;
          this.session = await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"] });
        }
        this.set({ status: "ready", progress: 1 });
      } catch (e) {
        this.loading = null;
        this.set({ status: "error", error: e instanceof Error ? e.message : String(e) });
        throw e;
      }
    })();
    return this.loading;
  }

  /** Predict human move distributions for several self-ratings in one batched forward pass. */
  predict(fen: string, selfElos: number[], oppoElo: number): Promise<MaiaPrediction[]> {
    const clamp = (x: number) => Math.round(Math.min(MAIA_MAX_ELO, Math.max(MAIA_MIN_ELO, x)));
    const elos = selfElos.map(clamp);
    const oppo = clamp(oppoElo);
    const key = fen.split(" ").slice(0, 4).join(" ") + "|" + elos.join(",") + "|" + oppo;
    const hit = this.cache.get(key);
    if (hit) return Promise.resolve(hit);
    const job = () => this.infer(fen, elos, oppo).then((r) => {
      if (this.cache.size > 4000) this.cache.clear();
      this.cache.set(key, r);
      return r;
    });
    const p = this.chain.then(job, job);
    this.chain = p.catch(() => undefined);
    return p;
  }

  private async infer(fen: string, elos: number[], oppo: number): Promise<MaiaPrediction[]> {
    if (!this.session) throw new Error("Maia model not loaded");
    const black = fen.split(" ")[1] === "b";
    const canon = black ? mirrorFen(fen) : fen;
    const chess = new Chess(canon);
    const legal: { idx: number; uci: string }[] = [];
    for (const m of chess.moves({ verbose: true })) {
      const uci = m.from + m.to + (m.promotion || "");
      const idx = MOVE_INDEX.get(uci);
      if (idx !== undefined) legal.push({ idx, uci });
    }
    const tokens = boardTokens(canon);
    const B = elos.length;
    const all = new Float32Array(B * 768);
    for (let b = 0; b < B; b++) all.set(tokens, b * 768);
    const { Tensor } = this.ort;
    const out = await this.session.run({
      tokens: new Tensor("float32", all, [B, 64, 12]),
      elo_self: new Tensor("float32", Float32Array.from(elos), [B]),
      elo_oppo: new Tensor("float32", Float32Array.from(elos.map(() => oppo)), [B]),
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
      const moves = legal
        .map((l, i) => ({ uci: black ? mirrorUci(l.uci) : l.uci, p: ex[i] / sum }))
        .sort((a, c) => c.p - a.p);
      const L = lv[b * 3], D = lv[b * 3 + 1], W = lv[b * 3 + 2];
      const mx = Math.max(L, D, W);
      const eL = Math.exp(L - mx), eD = Math.exp(D - mx), eW = Math.exp(W - mx);
      const s = eL + eD + eW;
      res.push({
        elo: elos[b],
        moves,
        winStm: ((eW + 0.5 * eD) / s) * 100,
        wdl: [eW / s, eD / s, eL / s],
      });
    }
    return res;
  }
}

export const maia = new MaiaEngine();
