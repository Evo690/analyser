import { create } from "zustand";
import { ENGINE_SPECS, UciEngine } from "./stockfish";
import { DEFAULT_MAIA_MODEL, MAIA_MODELS, maia, type MaiaStatus } from "./maia";
import { fetchArchives, fetchMonth, fetchProfile, fetchStats, metaFromPgn, parseGame, type GameMeta, type Profile, type Stats } from "./games";
import { analysisSig, analyzeGame, PRESETS, type AnalysisSettings, type GameAnalysis } from "./analysis";
import { analysisKey, deleteAnalyses, deleteAnalysis as deleteStoredAnalysis, deleteStudy as deleteStoredStudy, loadAllAnalyses, loadAnalyses, loadStudies, saveAnalysis, saveStudy as persistStudy, type StudyEntry, type StoredAnalysis } from "./db";

export type View = "home" | "games" | "review" | "profile" | "lab" | "library";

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
const defaultSettings: AnalysisSettings = { engineId: "sf17-lite", presetId: "standard", maia: true, maiaModelId: DEFAULT_MAIA_MODEL };

function loadSettings(): AnalysisSettings {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "null");
    if (s && ENGINE_SPECS.some((e) => e.id === s.engineId) && PRESETS.some((p) => p.id === s.presetId) && (!s.maiaModelId || MAIA_MODELS.some((m) => m.id === s.maiaModelId))) return { ...defaultSettings, ...s };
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
  labFen: string;
  setLabFen: (fen: string) => void;

  libraryAnalyses: StoredAnalysis[];
  studies: StudyEntry[];
  refreshLibrary: () => Promise<void>;
  addStudy: (study: StudyEntry) => Promise<void>;
  removeStudy: (id: string) => Promise<void>;
  removeStoredAnalysis: (id: string) => Promise<void>;
  openStudy: (study: StudyEntry) => Promise<void>;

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
        const gameId = r.analysis.id; // GameAnalysis.id is the chess.com game id, regardless of storage key
        analyses[gameId] = r.analysis;
        metaById[gameId] = r.meta;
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

  labFen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
  setLabFen: (labFen) => set({ labFen }),
  libraryAnalyses: [],
  studies: [],
  refreshLibrary: async () => {
    const [libraryAnalyses, studies] = await Promise.all([loadAllAnalyses(), loadStudies()]);
    set({ libraryAnalyses, studies });
  },
  addStudy: async (study) => {
    await persistStudy(study);
    set((s) => ({ studies: [study, ...s.studies.filter((x) => x.id !== study.id)].sort((a, b) => b.createdAt - a.createdAt) }));
  },
  removeStudy: async (id) => {
    await deleteStoredStudy(id);
    set((s) => ({ studies: s.studies.filter((x) => x.id !== id) }));
  },
  removeStoredAnalysis: async (key) => {
    await deleteStoredAnalysis(key);
    set((s) => {
      const rec = s.libraryAnalyses.find((r) => r.id === key);
      const analyses = { ...s.analyses };
      const gameId = rec?.analysis.id;
      if (gameId) delete analyses[gameId];
      return { analyses, libraryAnalyses: s.libraryAnalyses.filter((r) => r.id !== key) };
    });
  },
  openStudy: async (study) => {
    if (study.gameId && study.meta) {
      if (get().username !== study.username) {
        await get().loadUser(study.username);
        if (get().username !== study.username) {
          const stored = await loadAnalyses(study.username);
          const analyses: Record<string, GameAnalysis> = {};
          const metaById: Record<string, GameMeta> = {};
          for (const r of stored) { analyses[r.analysis.id] = r.analysis; metaById[r.analysis.id] = r.meta; }
          set({ username: study.username, profile: null, stats: {}, analyses, metaById, games: [study.meta], archives: [], monthsLoaded: 0 });
        }
      }
      set((s) => ({
        metaById: { ...s.metaById, [study.gameId!]: study.meta! },
        games: s.games.some((g) => g.id === study.gameId) ? s.games : [study.meta!, ...s.games],
      }));
      get().selectGame(study.gameId, study.ply ?? 0);
    } else {
      set({ labFen: study.fen, view: "lab", selectedId: null });
    }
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
    await maia.load(get().settings.maiaModelId);
  },

  analyses: {},
  clearAnalyses: async () => {
    const username = get().username;
    await deleteAnalyses(username);
    set((s) => ({ analyses: {}, libraryAnalyses: s.libraryAnalyses.filter((r) => r.username !== username) }));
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
          await maia.load(settings.maiaModelId);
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
          const record = { id: analysisKey(get().username, id), username: get().username, meta, analysis: a };
          set((s) => ({ analyses: { ...s.analyses, [id]: a }, libraryAnalyses: [record, ...s.libraryAnalyses.filter((x) => x.id !== id)] }));
          void saveAnalysis(record);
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
