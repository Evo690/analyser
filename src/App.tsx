import { useEffect, useState } from "react";
import { useApp, type View } from "@/lib/store";
import { useShallow } from "zustand/react/shallow";
import { maia } from "@/lib/maia";
import { cn } from "@/utils/cn";
import { Home } from "@/components/Home";
import { GamesView } from "@/components/GamesView";
import { ReviewView } from "@/components/ReviewView";
import { ProfileView } from "@/components/ProfileView";
import { ModelSettings } from "@/components/ModelSettings";
import { LibraryView } from "@/components/LibraryView";
import { Icon, Spinner } from "@/components/ui";

function Logo() {
  return (
    <svg width="26" height="26" viewBox="0 0 32 32" fill="none">
      <path d="M16 3 29 26H3z" stroke="#3ecf8e" strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M16 3v23M16 14 29 26" stroke="#7c3aed" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

function StatusDot({ state }: { state: "idle" | "loading" | "ready" | "error" }) {
  return <span className={cn("h-1.5 w-1.5 rounded-full", state === "ready" ? "bg-good" : state === "loading" ? "bg-amber-400 pulse-bar" : state === "error" ? "bg-bad" : "bg-ink-400")} />;
}

export default function App() {
  // Selective subscription: without it every store tick (e.g. analysis progress)
  // re-renders the whole shell.
  const { view, setView, username, loadUser, selectedId, setSettingsOpen, engineStates, settings, maiaStatus, queue, analyses } = useApp(
    useShallow((s) => ({
      view: s.view,
      setView: s.setView,
      username: s.username,
      loadUser: s.loadUser,
      selectedId: s.selectedId,
      setSettingsOpen: s.setSettingsOpen,
      engineStates: s.engineStates,
      settings: s.settings,
      maiaStatus: s.maiaStatus,
      queue: s.queue,
      analyses: s.analyses,
    })),
  );
  const [q, setQ] = useState("");

  useEffect(() => {
    // Restore the selected Maia model only if its weights are already cached.
    const modelId = settings.maiaModelId;
    maia.isCached(modelId).then((cached) => {
      if (cached) maia.load(modelId).catch(() => undefined);
    });
  }, [settings.maiaModelId]);

  const es = engineStates[settings.engineId];
  const engState = es?.state ?? "idle";
  const maiaUiState = maia.statusModelId === settings.maiaModelId ? maiaStatus : "idle";
  const nav: { id: View; label: string; icon: string; show: boolean }[] = [
    { id: "games", label: "Games", icon: "list", show: !!username },
    { id: "review", label: "Review", icon: "target", show: !!selectedId },
    { id: "profile", label: "Profile", icon: "chart", show: !!username },
    { id: "library", label: "Library", icon: "book", show: true },
    { id: "lab", label: "Lab", icon: "flask", show: true },
  ];

  return (
    <div className="flex min-h-full flex-col overflow-x-hidden">
      <header className="sticky top-0 z-40 border-b border-ink-600/70 bg-ink-900/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center gap-4 px-4 sm:px-7">
          <button onClick={() => setView(username ? "games" : "home")} className="flex shrink-0 cursor-pointer items-center gap-2.5 rounded-lg pr-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-engine">
            <Logo />
            <span className="text-[17px] font-extrabold tracking-tight">Prism</span>
          </button>
          <nav aria-label="Main navigation" className="flex h-full items-center gap-1 border-l border-ink-500/40 pl-3 sm:pl-5">
            {nav
              .filter((n) => n.show)
              .map((n) => (
                <button
                  key={n.id}
                  onClick={() => setView(n.id)}
                  aria-current={view === n.id ? "page" : undefined}
                  className={cn("relative flex h-full cursor-pointer items-center gap-2 px-2.5 text-[13px] font-medium transition-colors sm:px-4", view === n.id ? "text-ink-50" : "text-ink-300 hover:text-ink-50", view === n.id && "after:absolute after:inset-x-2 after:bottom-0 after:h-[2px] after:rounded-full after:bg-engine sm:after:inset-x-4")}
                >
                  <Icon name={n.icon} size={15} />
                  <span className="hidden sm:inline">{n.label}</span>
                </button>
              ))}
          </nav>
          <span className="flex-1" />
          {username && (
            <form
              className="hidden items-center md:flex"
              onSubmit={(e) => {
                e.preventDefault();
                if (q.trim()) {
                  loadUser(q);
                  setQ("");
                }
              }}
            >
              <div className="relative">
                <Icon name="search" size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-300" />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`@${username}`} className="w-40 rounded-lg border border-ink-500/40 bg-ink-800 py-1.5 pl-8 pr-2 text-xs outline-none placeholder:text-ink-300 focus:border-engine/60" />
              </div>
            </form>
          )}
          {queue.running && (
            <span className="hidden items-center gap-2 rounded-full bg-engine/10 px-3 py-1 text-xs text-engine sm:flex">
              <Spinner size={12} /> {Math.min(queue.index + 1, queue.ids.length)}/{queue.ids.length}
            </span>
          )}
          <button onClick={() => setSettingsOpen(true)} aria-label="Engine settings" title="Engine settings" className="flex shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-ink-500/50 bg-ink-850 px-2.5 py-2 text-xs text-ink-100 transition hover:border-ink-300/70 hover:bg-ink-800 sm:gap-3 sm:px-3.5">
            <span className="flex items-center gap-1.5"><StatusDot state={engState} /> <span className="hidden md:inline">SF</span></span>
            <span className="flex items-center gap-1.5">
              <StatusDot state={maia.loadedModelId === settings.maiaModelId && maiaUiState === "ready" ? "ready" : maiaUiState === "error" ? "error" : maiaUiState === "idle" ? "idle" : "loading"} /> <span className="hidden md:inline">Maia</span>
            </span>
            <Icon name="sliders" size={14} className="text-ink-300" />
          </button>
        </div>
      </header>

      <main className="flex-1">
        {view === "home" && <Home />}
        {view === "games" && (username ? <GamesView /> : <Home />)}
        {view === "review" && (selectedId ? <ReviewView key={selectedId} /> : <GamesView />)}
        {view === "profile" && <ProfileView key={Object.keys(analyses).length} />}
        {view === "library" && <LibraryView />}
        {view === "lab" && <ReviewView lab key="lab" />}
      </main>

      <footer className="mt-10 border-t border-ink-600/40 px-4 py-5 text-center text-[11px] leading-relaxed text-ink-400">
        Stockfish (GPL-3.0) · Maia-3 by CSSLab (AGPL-3.0) · 5M ONNX conversion by Chess League Masters · ONNX Runtime Web · chess.js · Not affiliated with chess.com
      </footer>
      <ModelSettings />
    </div>
  );
}
