// Maia-3: neural networks trained on millions of human games that predict the move a human
// of a given rating would play (plus a human-calibrated win probability).
// Runs fully in the browser through onnxruntime-web (WASM). Encoding follows the Maia platform.
//
// Two variants are available:
//   · standard — the 45 MB single-position model (the app's original),
//   · fast     — the 5M-parameter model with an 8-ply history input (21 MB, quicker inference).
import { Chess } from "chess.js";
import MOVES from "../data/maiaMoves.json";

const ORT_BASE = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.23.0/dist/";
const CACHE_NAME = "prism-models-v1";
export const MAIA_MIN_ELO = 600;
export const MAIA_MAX_ELO = 2600;

export type MaiaModelId = "standard" | "fast";

export interface MaiaModelSpec {
  id: MaiaModelId;
  label: string;
  desc: string;
  sizeMB: number;
  urls: string[];
  /** true → input is the last 8 positions (64×96 tokens) instead of the current one (64×12). */
  history: boolean;
  inputs: { tokens: string; self: string; oppo: string };
  outputs: { move: string; value: string };
}

export const MAIA_MODELS: MaiaModelSpec[] = [
  {
    id: "standard",
    label: "Maia-3 Standard",
    desc: "The original 45 MB human model: one position at a time, conditioned on both players' ratings (600–2600). Most tested path.",
    sizeMB: 45,
    urls: ["https://raw.githubusercontent.com/CSSLab/maia-platform-frontend/main/public/maia3/maia3_simplified.onnx"],
    history: false,
    inputs: { tokens: "tokens", self: "elo_self", oppo: "elo_oppo" },
    outputs: { move: "logits_move", value: "logits_value" },
  },
  {
    id: "fast",
    label: "Maia-3 Fast · 5M",
    desc: "The 5M-parameter Maia-3 (21 MB) that also sees the last 8 positions — smaller download and faster inference, same rating conditioning.",
    sizeMB: 21,
    urls: ["https://raw.githubusercontent.com/ryan-senn/clm-maia3-onnx/main/maia3-5m.onnx"],
    history: true,
    inputs: { tokens: "tokens", self: "self_elo", oppo: "oppo_elo" },
    outputs: { move: "logits_move", value: "logits_value" },
  },
];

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

const HISTORY_LEN = 8;

/** (64, 96): the last 8 positions oldest-first, each from its own side-to-move's view,
 *  padded at the oldest end with the earliest position (matches maia3's get_historical_tokens). */
function historyTokens(history: string[]): Float32Array {
  const padded: string[] = [];
  const src = history.length ? history : [START_FEN];
  for (let i = 0; i < HISTORY_LEN - src.length; i++) padded.push(src[0]);
  for (const f of src.slice(-HISTORY_LEN)) padded.push(f);
  const out = new Float32Array(64 * HISTORY_LEN * 12);
  padded.forEach((fen, k) => {
    const black = fen.split(" ")[1] === "b";
    const canon = black ? mirrorFen(fen) : fen;
    const t = boardTokens(canon);
    for (let s = 0; s < 64; s++) for (let c = 0; c < 12; c++) out[s * 96 + k * 12 + c] = t[s * 12 + c];
  });
  return out;
}

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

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
  activeId: MaiaModelId = "standard";
  private ort: OrtModule = null;
  private session: any = null; // eslint-disable-line @typescript-eslint/no-explicit-any
  private sessionSpec: MaiaModelId | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private cache = new Map<string, MaiaPrediction[]>();
  private loading: Promise<void> | null = null;
  private subs = new Set<() => void>();

  get spec(): MaiaModelSpec {
    return MAIA_MODELS.find((m) => m.id === this.activeId) ?? MAIA_MODELS[0];
  }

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

  /** Switch the active human model. Unloaded until load() is called again. */
  setModel(id: MaiaModelId) {
    if (id === this.activeId) return;
    this.activeId = id;
    this.session = null;
    this.sessionSpec = null;
    this.loading = null;
    this.cache.clear();
    this.set({ status: "idle", progress: 0, error: "" });
  }

  private async fetchModel(spec: MaiaModelSpec): Promise<ArrayBuffer> {
    let cache: Cache | null = null;
    try {
      if ("caches" in self) cache = await caches.open(CACHE_NAME);
    } catch {
      cache = null;
    }
    for (const url of spec.urls) {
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
    for (const url of spec.urls) {
      try {
        const res = await fetch(url);
        if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
        const total = Number(res.headers.get("content-length")) || spec.sizeMB * 1024 * 1024;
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

  async isCached(id?: MaiaModelId): Promise<boolean> {
    try {
      if (!(("caches" in self) as boolean)) return false;
      const spec = MAIA_MODELS.find((m) => m.id === (id ?? this.activeId));
      if (!spec) return false;
      const cache = await caches.open(CACHE_NAME);
      for (const url of spec.urls) if (await cache.match(url)) return true;
    } catch {
      /* ignore */
    }
    return false;
  }

  load(id?: MaiaModelId): Promise<void> {
    const target = id ?? this.activeId;
    if (id && id !== this.activeId) this.setModel(id);
    if (this.session && this.sessionSpec === target) return Promise.resolve();
    if (this.loading) return this.loading;
    const spec = MAIA_MODELS.find((m) => m.id === target)!;
    this.loading = (async () => {
      try {
        this.set({ status: "loading", progress: 0, error: "" });
        const [ort, buf] = await Promise.all([
          import(/* @vite-ignore */ ORT_BASE + "ort.wasm.min.mjs"),
          this.fetchModel(spec),
        ]);
        this.ort = ort;
        ort.env.wasm.wasmPaths = ORT_BASE;
        ort.env.wasm.numThreads = 1;
        this.set({ status: "loading", progress: 1 });
        const bytes = new Uint8Array(buf);
        let session: any; // eslint-disable-line @typescript-eslint/no-explicit-any
        try {
          ort.env.wasm.proxy = true; // run inference in ORT's own worker, keeping the UI thread free
          session = await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"] });
        } catch (e) {
          console.warn("ORT proxy worker unavailable, falling back to main thread", e);
          ort.env.wasm.proxy = false;
          session = await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"] });
        }
        if (this.activeId !== spec.id) return; // switched models while loading — discard
        this.session = session;
        this.sessionSpec = spec.id;
        this.set({ status: "ready", progress: 1 });
      } catch (e) {
        this.loading = null;
        this.set({ status: "error", error: e instanceof Error ? e.message : String(e) });
        throw e;
      }
    })();
    return this.loading;
  }

  /** Predict human move distributions for several self-ratings in one batched forward pass.
   *  `history` (oldest→newest, ending at `fen`) is only used by history-input models. */
  predict(fen: string, selfElos: number[], oppoElo: number, history?: string[]): Promise<MaiaPrediction[]> {
    const spec = this.spec;
    const clamp = (x: number) => Math.round(Math.min(MAIA_MAX_ELO, Math.max(MAIA_MIN_ELO, x)));
    const elos = selfElos.map(clamp);
    const oppo = clamp(oppoElo);
    const histKey = spec.history ? "|" + (history ?? [fen]).join(" ") : "";
    const key = spec.id + "|" + fen.split(" ").slice(0, 4).join(" ") + "|" + elos.join(",") + "|" + oppo + histKey;
    const hit = this.cache.get(key);
    if (hit) return Promise.resolve(hit);
    const job = () => this.infer(spec, fen, elos, oppo, history).then((r) => {
      if (this.cache.size > 4000) this.cache.clear();
      this.cache.set(key, r);
      return r;
    });
    const p = this.chain.then(job, job);
    this.chain = p.catch(() => undefined);
    return p;
  }

  private async infer(spec: MaiaModelSpec, fen: string, elos: number[], oppo: number, history?: string[]): Promise<MaiaPrediction[]> {
    if (!this.session || this.sessionSpec !== spec.id) throw new Error("Maia model not loaded");
    const black = fen.split(" ")[1] === "b";
    const canon = black ? mirrorFen(fen) : fen;
    const chess = new Chess(canon);
    const legal: { idx: number; uci: string }[] = [];
    for (const m of chess.moves({ verbose: true })) {
      const uci = m.from + m.to + (m.promotion || "");
      const idx = MOVE_INDEX.get(uci);
      if (idx !== undefined) legal.push({ idx, uci });
    }
    const B = elos.length;
    const tokLen = spec.history ? 64 * HISTORY_LEN * 12 : 64 * 12;
    const one = spec.history ? historyTokens(history && history.length ? history : [fen]) : boardTokens(canon);
    const all = new Float32Array(B * tokLen);
    for (let b = 0; b < B; b++) all.set(one, b * tokLen);
    const { Tensor } = this.ort;
    const out = await this.session.run({
      [spec.inputs.tokens]: new Tensor("float32", all, spec.history ? [B, 64, HISTORY_LEN * 12] : [B, 64, 12]),
      [spec.inputs.self]: new Tensor("float32", Float32Array.from(elos), [B]),
      [spec.inputs.oppo]: new Tensor("float32", Float32Array.from(elos.map(() => oppo)), [B]),
    });
    const lm = out[spec.outputs.move].data as Float32Array;
    const lv = out[spec.outputs.value].data as Float32Array;
    const res: MaiaPrediction[] = [];
    const stride = 4352;
    for (let b = 0; b < B; b++) {
      const off = b * stride;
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
