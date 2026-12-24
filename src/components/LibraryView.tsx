import { useEffect, useMemo, useState } from "react";
import { recentUsers, useApp } from "@/lib/store";
import { useShallow } from "zustand/react/shallow";
import type { StudyEntry } from "@/lib/db";
import { Button, Chip, Icon, Spinner, fmtDate } from "./ui";

export function LibraryView() {
  const {
    username,
    libraryAnalyses,
    studies,
    refreshLibrary,
    loadUser,
    loadingUser,
    userError,
    openStudy,
    removeStudy,
    removeStoredAnalysis,
    setView,
  } = useApp(
    useShallow((s) => ({
      username: s.username,
      libraryAnalyses: s.libraryAnalyses,
      studies: s.studies,
      refreshLibrary: s.refreshLibrary,
      loadUser: s.loadUser,
      loadingUser: s.loadingUser,
      userError: s.userError,
      openStudy: s.openStudy,
      removeStudy: s.removeStudy,
      removeStoredAnalysis: s.removeStoredAnalysis,
      setView: s.setView,
    })),
  );
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  useEffect(() => { void refreshLibrary(); }, [refreshLibrary]);

  const accounts = useMemo(() => [...new Set([
    ...recentUsers(),
    ...libraryAnalyses.map((r) => r.username),
    ...studies.map((s) => s.username),
  ].filter(Boolean))], [libraryAnalyses, studies]);
  const visibleAnalyses = libraryAnalyses.filter((r) => !filter || r.username.includes(filter.toLowerCase()) || r.meta.white.username.toLowerCase().includes(filter.toLowerCase()) || r.meta.black.username.toLowerCase().includes(filter.toLowerCase()));
  const visibleStudies = studies.filter((s) => !filter || s.username.includes(filter.toLowerCase()) || s.title.toLowerCase().includes(filter.toLowerCase()));

  const browse = (name: string) => {
    if (!name.trim()) return;
    void loadUser(name.trim());
    setQuery("");
  };
  const openSavedAnalysis = (id: string, owner: string, meta: StudyEntry["meta"]) => {
    if (!meta) return;
    void openStudy({ id: `open:${id}`, username: owner, title: "Cached analysis", fen: "", createdAt: Date.now(), gameId: id, ply: 0, meta });
  };

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-7">
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-engine/25 bg-engine/5 px-2.5 py-1 text-[11px] text-engine"><Icon name="book" size={12} /> On this device</div>
          <h1 className="text-2xl font-semibold tracking-tight">Library & browse</h1>
          <p className="mt-1 text-sm text-ink-300">Cached reviews and study positions stay in this browser, organized by chess.com account.</p>
        </div>
        <Button variant="soft" onClick={() => setView(username ? "games" : "home")}><Icon name="list" size={14} /> {username ? `Back to @${username}` : "Analyze games"}</Button>
      </div>

      <section className="card mb-6 p-5 sm:p-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-center">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-engine/10 text-engine"><Icon name="search" size={18} /></div>
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">Browse a public chess.com account</h2>
            <p className="mt-1 text-xs text-ink-300">Open another player’s games, run the same engine scans, and save their reviews on this device—separate from your own.</p>
          </div>
          <form className="flex w-full gap-2 md:max-w-md" onSubmit={(e) => { e.preventDefault(); browse(query); }}>
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Username" spellCheck={false} autoCapitalize="off" className="min-w-0 flex-1 rounded-lg border border-ink-500/60 bg-ink-850 px-3 py-2 text-sm outline-none focus:border-engine/60" />
            <Button type="submit" variant="primary" disabled={loadingUser || !query.trim()}>{loadingUser ? <Spinner size={14} /> : <Icon name="search" size={14} />} Browse</Button>
          </form>
        </div>
        {userError && <p className="mt-3 text-xs text-bad">{userError}</p>}
        {accounts.length > 0 && <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-ink-600/50 pt-4 text-xs"><span className="mr-1 text-ink-300">Recent / saved accounts</span>{accounts.map((account) => <button key={account} onClick={() => browse(account)} className="rounded-full border border-ink-500/50 bg-ink-800 px-3 py-1.5 text-ink-100 transition hover:border-engine/50 hover:text-engine">@{account}</button>)}</div>}
      </section>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold">Saved on this device</h2>
          <p className="text-xs text-ink-300">{libraryAnalyses.length} cached {libraryAnalyses.length === 1 ? "analysis" : "analyses"} · {studies.length} saved {studies.length === 1 ? "position" : "positions"} · {accounts.length} accounts</p>
        </div>
        <div className="relative w-full sm:w-64"><Icon name="search" size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" /><input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter saved items" className="w-full rounded-lg border border-ink-500/50 bg-ink-850 py-2 pl-9 pr-3 text-xs outline-none focus:border-engine/60" /></div>
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <section className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-ink-600/50 px-4 py-3.5"><div className="flex items-center gap-2"><Icon name="cpu" size={15} className="text-engine" /><h3 className="text-sm font-semibold">Cached analyses</h3></div><Chip>{visibleAnalyses.length}</Chip></div>
          {visibleAnalyses.length ? <div className="divide-y divide-ink-600/50">{visibleAnalyses.map((r) => <div key={`${r.username}:${r.id}`} className="flex items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><span className="truncate text-sm font-medium">{r.meta.white.username} vs {r.meta.black.username}</span><Chip color="#3ecf8e">@{r.username}</Chip></div><div className="mt-1 flex flex-wrap gap-x-2 text-[11px] text-ink-300"><span>{r.meta.opening ?? "Game review"}</span><span>·</span><span>{r.analysis.engineName}</span><span>·</span><span>{fmtDate(r.analysis.createdAt / 1000)}</span></div></div>
            <button onClick={() => openSavedAnalysis(r.analysis.id, r.username, r.meta)} className="rounded-lg p-2 text-ink-300 transition hover:bg-ink-700 hover:text-engine" title="Open cached review"><Icon name="target" size={15} /></button>
            <button onClick={() => void removeStoredAnalysis(r.id)} className="rounded-lg p-2 text-ink-400 transition hover:bg-bad/10 hover:text-bad" title="Delete cached review"><Icon name="trash" size={15} /></button>
          </div>)}</div> : <Empty icon="cpu" text="No cached reviews match. Analyze any loaded account’s games to keep a local copy here." />}
        </section>

        <section className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-ink-600/50 px-4 py-3.5"><div className="flex items-center gap-2"><Icon name="book" size={15} className="text-human" /><h3 className="text-sm font-semibold">Study positions</h3></div><Chip color="#a78bfa">{visibleStudies.length}</Chip></div>
          {visibleStudies.length ? <div className="divide-y divide-ink-600/50">{visibleStudies.map((study) => <div key={study.id} className="flex items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{study.title}</div><div className="mt-1 flex flex-wrap gap-x-2 text-[11px] text-ink-300"><span>@{study.username}</span><span>·</span><span>{fmtDate(study.createdAt / 1000)}</span>{study.meta?.opening && <><span>·</span><span>{study.meta.opening}</span></>}</div></div>
            <button onClick={() => void openStudy(study)} className="rounded-lg p-2 text-ink-300 transition hover:bg-ink-700 hover:text-engine" title="Open saved position"><Icon name="play" size={15} /></button>
            <button onClick={() => void removeStudy(study.id)} className="rounded-lg p-2 text-ink-400 transition hover:bg-bad/10 hover:text-bad" title="Delete saved position"><Icon name="trash" size={15} /></button>
          </div>)}</div> : <Empty icon="book" text="Save a position from any game review or the Lab, and it will be waiting here next time." />}
        </section>
      </div>

      <p className="mt-5 text-center text-[11px] leading-relaxed text-ink-400">This library is local to this browser and is not uploaded or synced. Clearing browser site data removes it. Browsing another player only reads their public chess.com games; your saved cache remains grouped by account.</p>
    </div>
  );
}

function Empty({ icon, text }: { icon: string; text: string }) {
  return <div className="px-5 py-10 text-center"><Icon name={icon} size={20} className="mx-auto mb-2 text-ink-400" /><p className="mx-auto max-w-xs text-xs leading-relaxed text-ink-300">{text}</p></div>;
}
