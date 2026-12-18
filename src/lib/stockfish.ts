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
const U18 = "https://unpkg.com/stockfish@18.0.8/bin/";
const U19 = "https://unpkg.com/stockfish@19.0.2/bin/";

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
    id: "sf18-lite",
    name: "Stockfish 18 Lite",
    version: "18",
    sizeMB: 7,
    strength: "~3200 Elo",
    note: "Small NNUE net, single-threaded, loads in seconds. A great workhorse for quick scans.",
    js: U18 + "stockfish-18-lite-single.js",
    wasm: U18 + "stockfish-18-lite-single.wasm",
  },
  {
    id: "sf18-full",
    name: "Stockfish 18 NNUE",
    version: "18",
    sizeMB: 108,
    strength: "~3640 Elo",
    note: "Full-strength Stockfish 18 network. One-off 108 MB download, cached afterwards.",
    js: U18 + "stockfish-18-single.js",
    wasm: U18 + "stockfish-18-single.wasm",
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
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to download ${url} (${res.status})`);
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
}

export class UciEngine {
  readonly spec: EngineSpec;
  private worker: Worker;
  private listeners = new Set<(line: string) => void>();
  private chain: Promise<unknown> = Promise.resolve();
  private stopCurrent: (() => void) | null = null;
  private epoch = 0;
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
  }

  static async load(spec: EngineSpec, onProgress: (frac: number, label: string) => void): Promise<UciEngine> {
    const total = spec.sizeMB * 1024 * 1024;
    onProgress(0.01, "Downloading engine script");
    const jsText = await (await fetch(spec.js)).text();
    if (!jsText || jsText.length < 1000) throw new Error("Engine script download failed");
    const blobUrls: string[] = [];
    let hashWasm = spec.wasm;
    let loaded = jsText.length;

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
    worker.onerror = (e) => console.error("Stockfish worker error", e);
    await engine.handshake();
    onProgress(1, "Ready");
    return engine;
  }

  private send(cmd: string) {
    this.worker.postMessage(cmd);
  }

  private waitFor(pred: (l: string) => boolean, timeoutMs: number): Promise<string> {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        this.listeners.delete(fn);
        reject(new Error("Engine timed out"));
      }, timeoutMs);
      const fn = (l: string) => {
        if (pred(l)) {
          clearTimeout(t);
          this.listeners.delete(fn);
          resolve(l);
        }
      };
      this.listeners.add(fn);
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
    this.epoch++;
    this.stopCurrent?.();
  }

  analyze(fen: string, opts: SearchOptions = {}): Promise<SearchResult> {
    const run = () => this.runSearch(fen, opts);
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }

  private runSearch(fen: string, o: SearchOptions): Promise<SearchResult> {
    return new Promise((resolve) => {
      if (o.signal?.aborted) return resolve({ lines: [], aborted: true, depth: 0 });
      const stm = fen.split(" ")[1] === "b" ? "b" : "w";
      void stm;
      const best = new Map<number, EngineLine>();
      let aborted = false;
      let maxDepth = 0;
      let lastEmit = 0;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const myEpoch = this.epoch;

      const sorted = () => [...best.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]);

      const finish = () => {
        if (timer) clearTimeout(timer);
        this.listeners.delete(handler);
        this.stopCurrent = null;
        o.signal?.removeEventListener("abort", onAbort);
        resolve({ lines: sorted(), aborted, depth: maxDepth });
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
      this.listeners.add(handler);
      this.stopCurrent = () => {
        aborted = true;
        this.send("stop");
      };
      o.signal?.addEventListener("abort", onAbort);
      void myEpoch;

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
      this.cancel();
      this.send("quit");
    } catch {
      /* ignore */
    }
    this.worker.terminate();
    this.blobUrls.forEach((u) => URL.revokeObjectURL(u));
  }
}
