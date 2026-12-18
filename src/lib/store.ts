import { create } from "zustand";
import { ENGINE_SPECS, UciEngine } from "./stockfish";
import { maia, type MaiaStatus } from "./maia";
import { fetchArchives, fetchMonth, fetchProfile, fetchStats, metaFromPgn, parseGame, type GameMeta, type Profile, type Stats } from "./games";
import { analysisSig, analyzeGame, PRESETS, type AnalysisSettings, type GameAnalysis } from "./analysis";
import { deleteAnalyses, loadAnalyses, saveAnalysis } from "./db";

export type View = "home" | "games" | "review" | "profile" | "lab";

export interface EngineState {
  state: "idle" | "loading" | "ready" | "error";
  progress: number;
  label: string;
  error?: string;
}

export interface QueueState {
  ids: string[];
  index: number;
  progress: number;
  running: boolean;
  label: string;
  error?: string;
  failed: string[];
}

const SETTINGS_KEY = "prism.settings.v1";
const defaultSettings: AnalysisSettings = { engineId: "sf17-lite", presetId: "standard", maia: true };

function loadSettings(): AnalysisSettings {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "null");
    if (s && ENGINE_SPECS.some((e) => e.id === s.engineId) && PRESETS.some((p) => p.id === s.presetId)) return { ...defaultSettings, ...s };
  } catch {
    /* ignore */
  }
  return defaultSettings;
}

export function recentUsers(): string[] {
  try {
    return JSON.parse(localStorage.getItem("prism.recent") ?? "[]");
  } catch {
    return [];
  }
}
function pushRecent(u: string) {
  try {
    const list = [u, ...recentUsers().filter((x) => x !== u)].slice(0, 6);
    localStorage.setItem("prism.recent", JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

const engines = new Map<string, UciEngine>();
const enginePromises = new Map<string, Promise<UciEngine>>();
let abort: AbortController | null = null;

interface AppState {
  view: View;
  setView: (v: View) => void;

  username: string;
  profile: Profile | null;
  stats: Stats;
  archives: string[];
  monthsLoaded: number;
  games: GameMeta[];
  metaById: Record<string, GameMeta>;
  loadingUser: boolean;
  loadingGames: boolean;
  userError: string | null;
  loadUser: (name: string) => Promise<void>;
  loadMoreMonths: (count?: number) => Promise<void>;
  addPgn: (pgn: string) => string | null;

  selectedId: string | null;
  selectGame: (id: string, ply?: number) => void;
  initialPly: number | null;

  settings: AnalysisSettings;
  setSettings: (s: Partial<AnalysisSettings>) => void;

  engineStates: Record<string, EngineState>;
  maiaStatus: MaiaStatus;
  maiaProgress: number;
  maiaError: string;
  loadEngine: (id?: string) => Promise<UciEngine>;
  getEngine: (id?: string) => UciEngine | undefined;
  loadMaia: () => Promise<void>;

  analyses: Record<string, GameAnalysis>;
  clearAnalyses: () => Promise<void>;

  queue: QueueState;
  analyze: (ids: string[], opts?: { force?: boolean }) => Promise<void>;
  cancelQueue: () => void;
  settingsOpen: boolean;
  setSettingsOpen: (b: boolean) => void;
}

const idleQueue: QueueState = { ids: [], index: 0, progress: 0, running: false, label: "", failed: [] };

export const useApp = create<AppState>((set, get) => ({
  view: "home",
  setView: (view) => set({ view }),

  username: "",
  profile: null,
  stats: {},
  archives: [],
  monthsLoaded: 0,
  games: [],
  metaById: {},
  loadingUser: false,
  loadingGames: false,
  userError: null,

  loadUser: async (raw) => {
    const name = raw.trim().replace(/^@/, "").toLowerCase();
    if (!name) return;
    set({ loadingUser: true, userError: null });
    try {
      const [profile, stats, archives] = await Promise.all([fetchProfile(name), fetchStats(name), fetchArchives(name)]);
      const stored = await loadAnalyses(name);
      const analyses: Record<string, GameAnalysis> = {};
      const metaById: Record<string, GameMeta> = {};
      for (const r of stored) {
        analyses[r.id] = r.analysis;
        metaById[r.id] = r.meta;
      }
      pushRecent(profile.username.toLowerCase());
      set({
        username: profile.username.toLowerCase(),
        profile,
        stats,
        archives,
        monthsLoaded: 0,
        games: [],
        analyses,
        metaById,
        view: "games",
        selectedId: null,
        queue: idleQueue,
      });
      await get().loadMoreMonths(2);
    } catch (e) {
      set({ userError: e instanceof Error ? e.message : "Could not load player" });
    } finally {
      set({ loadingUser: false });
    }
  },

  loadMoreMonths: async (count = 1) => {
    const { archives, monthsLoaded, games, metaById } = get();
    const remaining = archives.length - monthsLoaded;
    if (remaining <= 0) return;
    set({ loadingGames: true });
    try {
      const take = Math.min(count, remaining);
      const urls = archives.slice(archives.length - monthsLoaded - take, archives.length - monthsLoaded).reverse();
      const batches: GameMeta[][] = [];
      for (const u of urls) batches.push(await fetchMonth(u));
      const next = [...games, ...batches.flat()];
      const idx = { ...metaById };
      for (const g of next) idx[g.id] = g;
      set({ games: next, metaById: idx, monthsLoaded: monthsLoaded + take });
    } catch (e) {
      set({ userError: e instanceof Error ? e.message : "Could not load games" });
    } finally {
      set({ loadingGames: false });
    }
  },

  addPgn: (pgn) => {
    const meta = metaFromPgn(pgn);
    if (!parseGame(meta)) return null;
    set((s) => ({ metaById: { ...s.metaById, [meta.id]: meta } }));
    return meta.id;
  },

  selectedId: null,
  initialPly: null,
  selectGame: (id, ply) => set({ selectedId: id, view: "review", initialPly: ply ?? null }),

  settings: loadSettings(),
  setSettings: (s) => {
    const settings = { ...get().settings, ...s };
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      /* ignore */
    }
    set({ settings });
  },

  engineStates: {},
  maiaStatus: maia.status,
  maiaProgress: maia.progress,
  maiaError: maia.error,

  getEngine: (id) => engines.get(id ?? get().settings.engineId),

  loadEngine: (id) => {
    const engineId = id ?? get().settings.engineId;
    const existing = enginePromises.get(engineId);
    if (existing) return existing;
    const spec = ENGINE_SPECS.find((e) => e.id === engineId)!;
    const upd = (p: Partial<EngineState>) =>
      set((s) => ({ engineStates: { ...s.engineStates, [engineId]: { ...(s.engineStates[engineId] ?? { state: "idle", progress: 0, label: "" }), ...p } } }));
    upd({ state: "loading", progress: 0, label: "Starting…", error: undefined });
    const p = UciEngine.load(spec, (progress, label) => upd({ progress, label }))
      .then((eng) => {
        engines.set(engineId, eng);
        upd({ state: "ready", progress: 1, label: "Ready" });
        return eng;
      })
      .catch((e) => {
        enginePromises.delete(engineId);
        upd({ state: "error", error: e instanceof Error ? e.message : String(e), label: "Failed" });
        throw e;
      });
    enginePromises.set(engineId, p);
    return p;
  },

  loadMaia: async () => {
    await maia.load();
  },

  analyses: {},
  clearAnalyses: async () => {
    await deleteAnalyses(get().username);
    set({ analyses: {} });
  },

  queue: idleQueue,
  cancelQueue: () => {
    abort?.abort();
    get().getEngine()?.cancel();
  },

  analyze: async (ids, opts) => {
    if (get().queue.running) return;
    const settings = get().settings;
    const sig = analysisSig(settings);
    const todo = ids.filter((id) => opts?.force || get().analyses[id]?.sig !== sig);
    if (!todo.length) return;
    abort = new AbortController();
    const signal = abort.signal;
    const q = (p: Partial<QueueState>) => set((s) => ({ queue: { ...s.queue, ...p } }));
    set({ queue: { ids: todo, index: 0, progress: 0, running: true, label: "Loading engines…", failed: [] } });
    try {
      const preset = PRESETS.find((p) => p.id === settings.presetId)!;
      const engine = await get().loadEngine(settings.engineId);
      let useMaia = false;
      if (settings.maia) {
        q({ label: "Loading Maia human model…" });
        try {
          await maia.load();
          useMaia = true;
        } catch (e) {
          console.warn("Maia unavailable", e);
        }
      }
      for (let i = 0; i < todo.length; i++) {
        if (signal.aborted) break;
        const id = todo[i];
        const meta = get().metaById[id];
        const parsed = meta ? parseGame(meta) : null;
        if (!meta || !parsed) {
          q({ failed: [...get().queue.failed, id] });
          continue;
        }
        q({ index: i, progress: 0, label: `${meta.white.username} vs ${meta.black.username}` });
        try {
          const a = await analyzeGame(parsed, settings, { engine, preset, useMaia }, (done, total) => q({ progress: done / total }), signal);
          set((s) => ({ analyses: { ...s.analyses, [id]: a } }));
          void saveAnalysis({ id, username: get().username, meta, analysis: a });
        } catch (e) {
          if (e instanceof DOMException && e.name === "AbortError") break;
          console.error(e);
          q({ failed: [...get().queue.failed, id], error: e instanceof Error ? e.message : String(e) });
        }
      }
    } catch (e) {
      q({ error: e instanceof Error ? e.message : String(e) });
    } finally {
      q({ running: false, index: todo.length, progress: 1, label: "" });
    }
  },

  settingsOpen: false,
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
}));

// mirror Maia's own status into the store
maia.subscribe(() => useApp.setState({ maiaStatus: maia.status, maiaProgress: maia.progress, maiaError: maia.error }));
