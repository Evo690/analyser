import { useEffect } from "react";
import { useApp } from "@/lib/store";
import { useShallow } from "zustand/react/shallow";
import { ENGINE_SPECS } from "@/lib/stockfish";
import { PRESETS } from "@/lib/analysis";
import { MAIA_MODELS, maia } from "@/lib/maia";
import { cn } from "@/utils/cn";
import { Button, Chip, Icon, ProgressBar, Spinner } from "./ui";

export function ModelSettings() {
  const { settingsOpen, setSettingsOpen, settings, setSettings, engineStates, loadEngine, maiaStatus, maiaProgress, maiaError, loadMaia, clearAnalyses, username, analyses } = useApp(
    useShallow((s) => ({
      settingsOpen: s.settingsOpen,
      setSettingsOpen: s.setSettingsOpen,
      settings: s.settings,
      setSettings: s.setSettings,
      engineStates: s.engineStates,
      loadEngine: s.loadEngine,
      maiaStatus: s.maiaStatus,
      maiaProgress: s.maiaProgress,
      maiaError: s.maiaError,
      loadMaia: s.loadMaia,
      clearAnalyses: s.clearAnalyses,
      username: s.username,
      analyses: s.analyses,
    })),
  );
  useEffect(() => {
    if (!settingsOpen) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSettingsOpen(false);
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [settingsOpen, setSettingsOpen]);
  if (!settingsOpen) return null;
  const nAnalyses = Object.keys(analyses).length;
  const selectedMaia = MAIA_MODELS.find((m) => m.id === settings.maiaModelId)!;
  const selectedMaiaStatus = maia.statusModelId === settings.maiaModelId ? maiaStatus : "idle";
  const selectedMaiaReady = maia.loadedModelId === settings.maiaModelId && selectedMaiaStatus === "ready";

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/65 p-4 backdrop-blur-sm sm:p-8" onClick={() => setSettingsOpen(false)}>
      <div className="card fade-up w-full max-w-3xl bg-ink-800 p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold">Models & depth</h2>
            <p className="text-xs text-ink-300">Everything runs locally in your browser. Weights download once and are cached.</p>
          </div>
          <button autoFocus onClick={() => setSettingsOpen(false)} className="cursor-pointer rounded-lg p-2 text-ink-200 hover:bg-ink-600" aria-label="Close settings">
            <Icon name="x" size={18} />
          </button>
        </div>

        {/* engines */}
        <section className="mb-5">
          <h3 className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-engine">
            <Icon name="cpu" size={13} /> Engine · ground truth
          </h3>
          <div className="grid gap-2 sm:grid-cols-2">
            {ENGINE_SPECS.map((e) => {
              const st = engineStates[e.id];
              const active = settings.engineId === e.id;
              return (
                <div
                  key={e.id}
                  onClick={() => setSettings({ engineId: e.id })}
                  className={cn("cursor-pointer rounded-xl border p-3 transition", active ? "border-engine/60 bg-engine/8" : "border-ink-500/40 bg-ink-850/60 hover:border-ink-400")}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold">{e.name}</div>
                      <div className="mono text-[11px] text-ink-300">
                        {e.sizeMB} MB · {e.strength}
                      </div>
                    </div>
                    {active && <Chip color="#2dd4bf">selected</Chip>}
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-ink-200">{e.note}</p>
                  <div className="mt-2.5">
                    {st?.state === "loading" ? (
                      <div>
                        <ProgressBar value={st.progress} />
                        <p className="mt-1 flex items-center gap-1.5 text-[11px] text-ink-300">
                          <Spinner size={11} /> {st.label} {(st.progress * 100).toFixed(0)}%
                        </p>
                      </div>
                    ) : st?.state === "ready" ? (
                      <span className="flex items-center gap-1.5 text-xs text-good">
                        <Icon name="check" size={13} /> Loaded
                      </span>
                    ) : (
                      <div className="flex items-center gap-2">
                        <Button
                          variant="soft"
                          className="!px-2.5 !py-1 text-xs"
                          onClick={() => {
                            setSettings({ engineId: e.id });
                            loadEngine(e.id).catch(() => undefined);
                          }}
                        >
                          <Icon name="download" size={13} /> {st?.state === "error" ? "Retry" : "Load"}
                        </Button>
                        {st?.state === "error" && <span className="truncate text-[11px] text-rose-300">{st.error}</span>}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* presets */}
        <section className="mb-5">
          <h3 className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-played">
            <Icon name="layers" size={13} /> Analysis depth
          </h3>
          <div className="grid gap-2 sm:grid-cols-3">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                onClick={() => setSettings({ presetId: p.id })}
                className={cn("cursor-pointer rounded-xl border p-3 text-left transition", settings.presetId === p.id ? "border-played/60 bg-played/8" : "border-ink-500/40 bg-ink-850/60 hover:border-ink-400")}
              >
                <div className="text-sm font-semibold">{p.label}</div>
                <div className="mt-1 text-xs leading-relaxed text-ink-200">{p.desc}</div>
                <div className="mono mt-1.5 text-[11px] text-ink-300">≤ {(p.maxMs / 1000).toFixed(1)}s / position · ~{p.maxMs * 60 < 90000 ? Math.round((p.maxMs * 60) / 1000) + " s" : Math.round((p.maxMs * 60) / 60000) + " min"} per 30-move game</div>
              </button>
            ))}
          </div>
        </section>

        {/* maia */}
        <section className="mb-5">
          <h3 className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-human">
            <Icon name="user" size={13} /> Human model · Maia-3
          </h3>
          <div className="rounded-xl border border-human/30 bg-human/5 p-3.5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-human/20 pb-3">
              <label className="text-xs font-medium text-ink-100" htmlFor="maia-model-select">Model size</label>
              <select id="maia-model-select" value={settings.maiaModelId} disabled={selectedMaiaStatus === "loading" || selectedMaiaStatus === "downloading"} onChange={(e) => setSettings({ maiaModelId: e.target.value as typeof settings.maiaModelId })} className="rounded-lg border border-ink-500/60 bg-ink-850 px-3 py-2 text-xs text-ink-50 outline-none">
                {MAIA_MODELS.map((model) => <option key={model.id} value={model.id}>{model.name} · {model.sizeMB} MB</option>)}
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold">{selectedMaia.name}</div>
                <p className="mt-1 text-xs leading-relaxed text-ink-200">
                  Maia-3 by CSSLab predicts human moves conditioned on both players' ratings (600–2600). {selectedMaia.note} Runs locally through ONNX Runtime Web; the selected weights cache in this browser.
                </p>
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-100">
                <input type="checkbox" checked={settings.maia} onChange={(e) => setSettings({ maia: e.target.checked })} className="h-4 w-4 accent-violet-400" />
                Use in analysis
              </label>
            </div>
            <div className="mt-3">
              {selectedMaiaReady ? (
                <span className="flex items-center gap-1.5 text-xs text-good">
                  <Icon name="check" size={13} /> Loaded & cached
                </span>
              ) : selectedMaiaStatus === "downloading" || selectedMaiaStatus === "loading" ? (
                <div>
                  <ProgressBar value={maiaProgress} color="#a78bfa" />
                  <p className="mt-1 text-[11px] text-ink-300">{selectedMaiaStatus === "downloading" ? `Downloading… ${(maiaProgress * 100).toFixed(0)}%` : "Starting runtime…"}</p>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <Button variant="human" className="!px-2.5 !py-1 text-xs" onClick={() => loadMaia().catch(() => undefined)}>
                    <Icon name="download" size={13} /> {selectedMaiaStatus === "error" ? "Retry download" : "Download model"}
                  </Button>
                  {selectedMaiaStatus === "error" && <span className="truncate text-[11px] text-rose-300">{maiaError}</span>}
                </div>
              )}
            </div>
          </div>
        </section>

        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-ink-850/70 p-3 text-xs text-ink-200">
          <span>
            {nAnalyses} cached analys{nAnalyses === 1 ? "is" : "es"} {username && <>for <b>{username}</b></>} stored in this browser.
          </span>
          <div className="flex gap-2">
            <Button variant="danger" className="!py-1 text-xs" disabled={!nAnalyses} onClick={() => clearAnalyses()}>
              <Icon name="trash" size={13} /> Clear
            </Button>
            <Button variant="primary" className="!py-1 text-xs" onClick={() => setSettingsOpen(false)}>
              Done
            </Button>
          </div>
        </section>
      </div>
    </div>
  );
}
