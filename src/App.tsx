import { useEffect, useState } from "react";
import { useApp, type View } from "@/lib/store";
import { maia } from "@/lib/maia";
import { cn } from "@/utils/cn";
import { Home } from "@/components/Home";
import { GamesView } from "@/components/GamesView";
import { ReviewView } from "@/components/ReviewView";
import { ProfileView } from "@/components/ProfileView";
import { ScanView } from "@/components/ScanView";
import { ModelSettings } from "@/components/ModelSettings";
import { Icon, Spinner } from "@/components/ui";

function Logo() {
  return (
    <svg width="26" height="26" viewBox="0 0 32 32" fill="none">
      <path d="M16 3 29 26H3z" stroke="#2dd4bf" strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M16 3v23M16 14 29 26" stroke="#a78bfa" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

function StatusDot({ state }: { state: "idle" | "loading" | "ready" | "error" }) {
  return <span className={cn("h-1.5 w-1.5 rounded-full", state === "ready" ? "bg-good" : state === "loading" ? "bg-amber-400 pulse-bar" : state === "error" ? "bg-bad" : "bg-ink-400")} />;
}

export default function App() {
  const { view, setView, username, loadUser, selectedId, setSettingsOpen, engineStates, settings, maiaStatus, queue, analyses } = useApp();
  const [q, setQ] = useState("");

  useEffect(() => {
    // restore the selected Maia model silently if its weights are already cached in this browser
    maia.isCached(settings.maiaModel).then((c) => {
      if (c) maia.load(settings.maiaModel).catch(() => undefined);
    });
  }, [settings.maiaModel]);

  const es = engineStates[settings.engineId];
  const engState = es?.state ?? "idle";
  const nav: { id: View; label: string; icon: string; show: boolean }[] = [
    { id: "games", label: "Games", icon: "list", show: !!username },
    { id: "scan", label: "Scan", icon: "gauge", show: true },
    { id: "review", label: "Review", icon: "target", show: !!selectedId },
    { id: "profile", label: "Profile", icon: "chart", show: !!username },
    { id: "lab", label: "Lab", icon: "flask", show: true },
  ];

  return (
    <div className="flex min-h-full flex-col overflow-x-hidden">
      <header className="sticky top-0 z-40 border-b border-ink-500/30 bg-ink-900/80 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-[1500px] items-center gap-3 px-3 sm:px-5">
          <button onClick={() => setView(username ? "games" : "home")} className="flex cursor-pointer items-center gap-2.5">
            <Logo />
            <span className="hidden text-[17px] font-extrabold tracking-tight sm:inline">Prism</span>
          </button>
          <nav className="flex items-center gap-0.5 sm:ml-2">
            {nav
              .filter((n) => n.show)
              .map((n) => (
                <button
                  key={n.id}
                  onClick={() => setView(n.id)}
                  className={cn("flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition sm:px-3", view === n.id ? "bg-ink-600 text-white" : "text-ink-200 hover:bg-ink-700 hover:text-white")}
                >
                  <Icon name={n.icon} size={14} />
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
          <button onClick={() => setSettingsOpen(true)} className="flex shrink-0 cursor-pointer items-center gap-2.5 rounded-lg border border-ink-500/40 bg-ink-800 px-2.5 py-1.5 text-xs text-ink-100 hover:border-ink-400 sm:gap-3 sm:px-3">
            <span className="flex items-center gap-1.5"><StatusDot state={engState} /> SF</span>
            <span className="flex items-center gap-1.5">
              <StatusDot state={maiaStatus === "ready" ? "ready" : maiaStatus === "error" ? "error" : maiaStatus === "idle" ? "idle" : "loading"} /> Maia
            </span>
            <Icon name="sliders" size={14} className="text-ink-300" />
          </button>
        </div>
      </header>

      <main className="flex-1">
        {view === "home" && <Home />}
        {view === "games" && (username ? <GamesView /> : <Home />)}
        {view === "scan" && <ScanView />}
        {view === "review" && (selectedId ? <ReviewView key={selectedId} /> : <GamesView />)}
        {view === "profile" && <ProfileView key={Object.keys(analyses).length} />}
        {view === "lab" && <ReviewView lab key="lab" />}
      </main>

      <footer className="border-t border-ink-600/40 py-5 text-center text-[11px] text-ink-300">
        Stockfish (GPL-3.0) · Maia-3 by CSSLab, Univ. of Toronto · ONNX Runtime Web · chess.js · cburnett pieces · Not affiliated with chess.com
      </footer>
      <ModelSettings />
    </div>
  );
}
