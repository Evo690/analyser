// Stockfish (WASM) running in a Web Worker, driven over UCI.
// The engine binaries are streamed from a CDN on first use and cached by the browser;
// all computation happens locally on the user's machine.

export interface EngineSpec {
  id: string;
  name: string;
  version: string;
  sizeMB: number;
  strength: string;
  note: string;
  js: string;
  wasm: string;
  parts?: number;
}

const U17 = "https://unpkg.com/stockfish@17.1.0/src/";
const U19 = "https://unpkg.com/stockfish@19.0.2/bin/";

/** Abort a download if no bytes arrive within this window (CDN stall / dropped connection). */
const DOWNLOAD_STALL_MS = 45_000;

export const ENGINE_SPECS: EngineSpec[] = [
  {
    id: "sf17-lite",
    name: "Stockfish 17.1 Lite",
    version: "17.1",
    sizeMB: 7,
    strength: "~3200 Elo",
    note: "Best balance. Small NNUE net, single-threaded, loads in seconds.",
    js: U17 + "stockfish-17.1-lite-single-03e3232.js",
    wasm: U17 + "stockfish-17.1-lite-single-03e3232.wasm",
  },
  {
    id: "sf17-full",
    name: "Stockfish 17.1 NNUE",
    version: "17.1",
    sizeMB: 79,
    strength: "~3600 Elo",
    note: "Full-strength NNUE evaluation. One-off 79 MB download, cached afterwards.",
    js: U17 + "stockfish-17.1-single-a496a04.js",
    wasm: U17 + "stockfish-17.1-single-a496a04.wasm",
    parts: 6,
  },
  {
    id: "sf19-lite",
    name: "Stockfish 19 Lite",
    version: "19",
    sizeMB: 2,
    strength: "~3100 Elo",
    note: "Tiny 1 MB net. Fastest search, ideal for scanning lots of games.",
    js: U19 + "stockfish-19-lite-single.js",
    wasm: U19 + "stockfish-19-lite-single.wasm",
  },
  {
    id: "sf19-full",
    name: "Stockfish 19 NNUE",
    version: "19",
    sizeMB: 99,
    strength: "~3650 Elo",
    note: "Newest full network. Largest download, strongest evaluation.",
    js: U19 + "stockfish-19-single.js",
    wasm: U19 + "stockfish-19-single.wasm",
  },
];

export interface EngineLine {
  uci: string;
  pv: string[];
  cp: number | null; // side-to-move perspective
  mate: number | null; // side-to-move perspective
  wp: number; // side-to-move win % (0-100)
  depth: number;
  wdl?: [number, number, number];
  nps?: number;
}

export interface SearchOptions {
  depth?: number;
  maxMs?: number;
  multipv?: number;
  searchmoves?: string[];
  onInfo?: (lines: EngineLine[], depth: number) => void;
  signal?: AbortSignal;
}

export interface SearchResult {
  lines: EngineLine[];
  aborted: boolean;
  depth: number;
}

export function cpToWp(cp: number): number {
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export function scoreToWp(cp: number | null, mate: number | null): number {
  if (mate !== null) return mate > 0 ? 100 : 0;
  return cpToWp(cp ?? 0);
}

async function fetchWithProgress(url: string, onProgress: (loaded: number) => void): Promise<ArrayBuffer> {
  const ctrl = new AbortController();
  let stall: ReturnType<typeof setTimeout> | undefined;
  const kick = () => {
    if (stall) clearTimeout(stall);
    stall = setTimeout(() => ctrl.abort(), DOWNLOAD_STALL_MS);
  };
  const cleanup = () => {
    if (stall) clearTimeout(stall);
  };
  kick();
  const fail = (cause?: string) => new Error(`Download failed or stalled: ${url}${cause ? ` (${cause})` : ""}`);
  let res: Response;
  try {
    res = await fetch(url, { signal: ctrl.signal });
  } catch (e) {
    cleanup();
    throw fail(e instanceof Error ? e.message : undefined);
  }
  if (!res.ok) {
    cleanup();
    throw new Error(`Failed to download ${url} (${res.status})`);
  }
  try {
    if (!res.body) {
      const buf = await res.arrayBuffer();
      onProgress(buf.byteLength);
      return buf;
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      kick();
      chunks.push(value);
      loaded += value.length;
      onProgress(loaded);
    }
    const out = new Uint8Array(loaded);
    let pos = 0;
    for (const c of chunks) {
      out.set(c, pos);
      pos += c.length;
    }
    return out.buffer;
  } catch (e) {
    throw fail(e instanceof Error ? e.message : undefined);
  } finally {
    cleanup();
  }
}

export class UciEngine {
  readonly spec: EngineSpec;
  private worker: Worker;
  private listeners = new Set<(line: string) => void>();
  /** Rejectors for every pending handshake/search; all fire if the worker crashes. */
  private crashListeners = new Set<(err: Error) => void>();
  private chain: Promise<unknown> = Promise.resolve();
  private stopCurrent: (() => void) | null = null;
  private dead = false;
  private blobUrls: string[] = [];
  lastNps = 0;

  private constructor(spec: EngineSpec, worker: Worker, blobUrls: string[]) {
    this.spec = spec;
    this.worker = worker;
    this.blobUrls = blobUrls;
    worker.onmessage = (e: MessageEvent) => {
      const data = typeof e.data === "string" ? e.data : (e.data?.data ?? "");
      if (typeof data !== "string") return;
      for (const line of data.split("\n")) {
        const l = line.trim();
        if (l) this.listeners.forEach((fn) => fn(l));
      }
    };
    worker.onerror = (e) => {
      console.error("Stockfish worker error", e);
      // Without this, a crashed worker (e.g. OOM) leaves searches pending forever.
      this.markDead(new Error(`${spec.name} worker crashed${e?.message ? `: ${e.message}` : ""}`));
    };
  }

  private markDead(err: Error) {
    if (this.dead) return;
    this.dead = true;
    this.stopCurrent = null;
    const pending = [...this.crashListeners];
    this.crashListeners.clear();
    pending.forEach((fn) => fn(err));
  }

  static async load(spec: EngineSpec, onProgress: (frac: number, label: string) => void): Promise<UciEngine> {
    const total = spec.sizeMB * 1024 * 1024;
    onProgress(0.01, "Downloading engine script");
    const jsText = await (await fetch(spec.js, { signal: AbortSignal.timeout(60_000) })).text();
    if (!jsText || jsText.length < 1000) throw new Error("Engine script download failed");
    const blobUrls: string[] = [];
    let hashWasm = spec.wasm;
    const loaded = jsText.length;

    if (spec.parts) {
      // Multi-part wasm: the engine assembles it itself. Pre-warm the HTTP cache with progress.
      const base = spec.wasm.replace(/\.wasm$/, "");
      const per = new Array(spec.parts).fill(0);
      await Promise.all(
        Array.from({ length: spec.parts }, (_, i) =>
          fetchWithProgress(`${base}-part-${i}.wasm`, (n) => {
            per[i] = n;
            onProgress(Math.min(0.95, per.reduce((a, b) => a + b, 0) / total), "Downloading network weights");
          }).then(() => undefined),
        ),
      );
    } else {
      const buf = await fetchWithProgress(spec.wasm, (n) => onProgress(Math.min(0.95, (loaded + n) / total), "Downloading WebAssembly"));
      const wasmUrl = URL.createObjectURL(new Blob([buf], { type: "application/wasm" }));
      blobUrls.push(wasmUrl);
      hashWasm = wasmUrl;
    }

    onProgress(0.97, "Starting engine");
    const jsUrl = URL.createObjectURL(new Blob([jsText], { type: "text/javascript" }));
    blobUrls.push(jsUrl);
    const worker = new Worker(`${jsUrl}#${encodeURIComponent(hashWasm)}`);
    const engine = new UciEngine(spec, worker, blobUrls);
    try {
      await engine.handshake();
    } catch (e) {
      worker.terminate();
      blobUrls.forEach((u) => URL.revokeObjectURL(u));
      throw e;
    }
    onProgress(1, "Ready");
    return engine;
  }

  private send(cmd: string) {
    this.worker.postMessage(cmd);
  }

  private waitFor(pred: (l: string) => boolean, timeoutMs: number): Promise<string> {
    return new Promise((resolve, reject) => {
      const fail = (err: Error) => {
        cleanup();
        reject(err);
      };
      const cleanup = () => {
        clearTimeout(t);
        this.listeners.delete(fn);
        this.crashListeners.delete(onCrash);
      };
      const t = setTimeout(() => fail(new Error("Engine timed out")), timeoutMs);
      const fn = (l: string) => {
        if (pred(l)) {
          cleanup();
          resolve(l);
        }
      };
      const onCrash = (err: Error) => fail(err);
      this.listeners.add(fn);
      this.crashListeners.add(onCrash);
      if (this.dead) fail(new Error("Engine is no longer running"));
    });
  }

  private async handshake() {
    const uciok = this.waitFor((l) => l === "uciok", 90000);
    this.send("uci");
    await uciok;
    this.send("setoption name Hash value 32");
    this.send("setoption name UCI_ShowWDL value true");
    const ready = this.waitFor((l) => l === "readyok", 30000);
    this.send("isready");
    await ready;
  }

  /** Abort whatever is currently searching (queued jobs still run). */
  cancel() {
    this.stopCurrent?.();
  }

  analyze(fen: string, opts: SearchOptions = {}): Promise<SearchResult> {
    if (this.dead) return Promise.reject(new Error(`${this.spec.name} has stopped working — reload the page or pick another engine`));
    const run = () => this.runSearch(fen, opts);
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }

  private runSearch(fen: string, o: SearchOptions): Promise<SearchResult> {
    return new Promise((resolve, reject) => {
      if (this.dead) {
        reject(new Error("Engine is no longer running"));
        return;
      }
      const best = new Map<number, EngineLine>();
      let aborted = false;
      let maxDepth = 0;
      let lastEmit = 0;
      let timer: ReturnType<typeof setTimeout> | undefined;

      const sorted = () => [...best.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]);

      const finish = (err?: Error) => {
        if (timer) clearTimeout(timer);
        this.listeners.delete(handler);
        this.crashListeners.delete(onCrash);
        this.stopCurrent = null;
        o.signal?.removeEventListener("abort", onAbort);
        if (err) reject(err);
        else resolve({ lines: sorted(), aborted, depth: maxDepth });
      };

      const handler = (line: string) => {
        if (line.startsWith("bestmove")) return finish();
        if (!line.startsWith("info") || !line.includes(" pv ") || !line.includes(" score ")) return;
        const t = line.split(" ");
        const num = (key: string) => {
          const i = t.indexOf(key);
          return i >= 0 ? Number(t[i + 1]) : NaN;
        };
        const si = t.indexOf("score");
        const kind = t[si + 1];
        const val = Number(t[si + 2]);
        const bound = t[si + 3];
        if (bound === "lowerbound" || bound === "upperbound") return;
        const depth = num("depth");
        const mpv = Number.isNaN(num("multipv")) ? 1 : num("multipv");
        const pv = t.slice(t.indexOf("pv") + 1);
        if (!pv.length) return;
        const cp = kind === "cp" ? val : null;
        const mate = kind === "mate" ? val : null;
        const wi = t.indexOf("wdl");
        const wdl = wi >= 0 ? ([Number(t[wi + 1]), Number(t[wi + 2]), Number(t[wi + 3])] as [number, number, number]) : undefined;
        const nps = num("nps");
        if (!Number.isNaN(nps)) this.lastNps = nps;
        best.set(mpv, { uci: pv[0], pv, cp, mate, wp: scoreToWp(cp, mate), depth, wdl, nps: Number.isNaN(nps) ? undefined : nps });
        if (depth > maxDepth) maxDepth = depth;
        if (o.onInfo && Date.now() - lastEmit > 120) {
          lastEmit = Date.now();
          o.onInfo(sorted(), maxDepth);
        }
      };

      const onAbort = () => {
        aborted = true;
        this.send("stop");
      };
      const onCrash = (err: Error) => {
        aborted = true;
        finish(err);
      };
      this.listeners.add(handler);
      this.crashListeners.add(onCrash);
      this.stopCurrent = () => {
        aborted = true;
        this.send("stop");
      };
      o.signal?.addEventListener("abort", onAbort);

      this.send(`setoption name MultiPV value ${o.multipv ?? 1}`);
      this.send(`position fen ${fen}`);
      let go = "go";
      go += o.depth ? ` depth ${o.depth}` : " infinite";
      if (o.searchmoves?.length) go += ` searchmoves ${o.searchmoves.join(" ")}`;
      if (o.maxMs) timer = setTimeout(() => this.send("stop"), o.maxMs);
      this.send(go);
    });
  }

  dispose() {
    try {
      this.stopCurrent?.();
      this.send("quit");
    } catch {
      /* ignore */
    }
    // Make sure nothing is left awaiting a bestmove that will never arrive.
    this.markDead(new Error("Engine disposed"));
    this.worker.terminate();
    this.blobUrls.forEach((u) => URL.revokeObjectURL(u));
  }
}
