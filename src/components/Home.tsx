import { useState } from "react";
import { recentUsers, useApp } from "@/lib/store";
import { useShallow } from "zustand/react/shallow";
import { Button, Icon, Spinner } from "./ui";

function Feature({ icon, color, title, children }: { icon: string; color: string; title: string; children: React.ReactNode }) {
  return (
    <div className="card h-full p-6 transition duration-200 hover:-translate-y-0.5 hover:border-ink-400/70">
      <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl" style={{ background: color + "20", color }}>
        <Icon name={icon} size={18} />
      </div>
      <h3 className="mb-2 text-[15px] font-semibold tracking-tight">{title}</h3>
      <p className="text-[13px] leading-6 text-ink-200">{children}</p>
    </div>
  );
}

export function Home() {
  const { loadUser, loadingUser, userError, setView } = useApp(
    useShallow((s) => ({ loadUser: s.loadUser, loadingUser: s.loadingUser, userError: s.userError, setView: s.setView })),
  );
  const [name, setName] = useState("");
  const recents = recentUsers();
  const go = (n: string) => n.trim() && loadUser(n);

  return (
    <div className="mx-auto max-w-6xl px-4 pb-20 pt-12 sm:px-7 sm:pt-20">
      <div className="mx-auto max-w-3xl text-center">
        <div className="mx-auto mb-6 inline-flex items-center gap-2 rounded-full border border-ink-400/35 bg-ink-800/70 px-3.5 py-1.5 text-xs text-ink-200">
          <span className="h-1.5 w-1.5 rounded-full bg-good" /> 100% local — engines run in your browser, nothing is uploaded
        </div>
        <h1 className="text-balance text-4xl font-extrabold leading-[1.08] tracking-tight sm:text-6xl">
          See every game through <span className="bg-gradient-to-r from-engine via-sky-400 to-human bg-clip-text text-transparent">many minds</span>
        </h1>
        <p className="mx-auto mt-6 max-w-2xl text-pretty text-base leading-7 text-ink-200 sm:text-lg sm:leading-8">
          Stockfish tells you what's <i>true</i>. Maia tells you what <i>humans actually play</i>. Prism fuses both on your chess.com games to show where you really lose points — and why.
        </p>

        <form
          className="mx-auto mt-9 flex max-w-xl flex-col gap-2.5 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            go(name);
          }}
        >
          <div className="relative flex-1">
            <Icon name="user" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-300" size={17} />
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="chess.com username"
              spellCheck={false}
              autoCapitalize="off"
              className="w-full rounded-xl border border-ink-400/40 bg-ink-800 py-3.5 pl-10 pr-3 text-base outline-none transition placeholder:text-ink-300 focus:border-engine/70 focus:ring-4 focus:ring-engine/10"
            />
          </div>
          <Button type="submit" variant="primary" className="!rounded-xl !px-6 !py-3.5 text-base" disabled={loadingUser || !name.trim()}>
            {loadingUser ? <Spinner size={16} /> : <Icon name="search" size={17} />} Analyze
          </Button>
        </form>
        {userError && <p className="mt-3 text-sm text-rose-300">{userError}</p>}

        <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-xs text-ink-300">
          {recents.length > 0 && <span>Recent:</span>}
          {recents.map((r) => (
            <button key={r} onClick={() => go(r)} className="cursor-pointer rounded-full border border-ink-400/30 bg-ink-800/70 px-3 py-1 text-ink-100 hover:border-engine/50 hover:text-ink-50">
              {r}
            </button>
          ))}
          <span className="ml-1">Try:</span>
          {["hikaru", "magnuscarlsen", "gothamchess"].map((r) => (
            <button key={r} onClick={() => go(r)} className="cursor-pointer rounded-full border border-dashed border-ink-400/40 px-3 py-1 hover:border-human/60 hover:text-ink-50">
              {r}
            </button>
          ))}
        </div>
      </div>

      <div className="mb-5 mt-20 flex items-end justify-between gap-4 border-t border-ink-500/35 pt-8">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-engine">Why Prism</p>
          <h2 className="mt-1 text-xl font-semibold tracking-tight">One review. Two perspectives.</h2>
        </div>
        <span className="hidden text-xs text-ink-300 sm:inline">Private by design · runs in your browser</span>
      </div>
      <div className="grid items-stretch gap-5 md:grid-cols-3">
        <Feature icon="cpu" color="#2dd4bf" title="Engine truth · Stockfish 17/19">
          Pick a lite or full NNUE build, 1–5 principal variations, depth up to 20. Win-probability based grading, brilliancy &amp; great-move detection, tactical error taxonomy.
        </Feature>
        <Feature icon="user" color="#a78bfa" title="Human model · Maia-3">
          Predicts what a player of <i>your</i> rating plays. Surfaces natural mistakes vs. out-of-character lapses, hard-to-find moves, position difficulty and traps.
        </Feature>
        <Feature icon="layers" color="#fbbf24" title="Fusion · your fingerprint">
          Find which rating your habits resemble, benchmark yourself against humans at your level, and aggregate phases, openings, time trouble and leaks across all games.
        </Feature>
      </div>

      <div className="mt-10 flex flex-wrap items-center justify-center gap-3 text-sm text-ink-200">
        <span>No account? Explore any position:</span>
        <Button variant="soft" onClick={() => setView("lab")}>
          <Icon name="flask" /> Open analysis lab
        </Button>
      </div>
    </div>
  );
}
