import type { ReactNode } from "react";
import { cn } from "@/utils/cn";
import type { MoveClass } from "@/lib/analysis";

export const CLS: Record<MoveClass, { label: string; sym: string; color: string }> = {
  brilliant: { label: "Brilliant", sym: "!!", color: "#22d3c5" },
  great: { label: "Great move", sym: "!", color: "#60a5fa" },
  best: { label: "Best", sym: "★", color: "#86efac" },
  excellent: { label: "Excellent", sym: "✓", color: "#a3e635" },
  good: { label: "Good", sym: "·", color: "#94a3b8" },
  inaccuracy: { label: "Inaccuracy", sym: "?!", color: "#facc15" },
  mistake: { label: "Mistake", sym: "?", color: "#fb923c" },
  blunder: { label: "Blunder", sym: "??", color: "#f43f5e" },
};

const ICONS: Record<string, ReactNode> = {
  search: (<><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>),
  cpu: (<><rect x="5" y="5" width="14" height="14" rx="2" /><rect x="9" y="9" width="6" height="6" /><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3" /></>),
  user: (<><circle cx="12" cy="8" r="4" /><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1" /></>),
  flip: <path d="M7 4v16M7 4 3 8M7 4l4 4M17 20V4M17 20l-4-4M17 20l4-4" />,
  left: <path d="m15 18-6-6 6-6" />,
  right: <path d="m9 18 6-6-6-6" />,
  first: <path d="m18 17-5-5 5-5M11 17l-5-5 5-5" />,
  last: <path d="m6 17 5-5-5-5M13 17l5-5-5-5" />,
  sliders: (<><path d="M4 6h8M18 6h2M4 12h2M12 12h8M4 18h10M20 18h0" /><circle cx="15" cy="6" r="2" /><circle cx="9" cy="12" r="2" /><circle cx="17" cy="18" r="2" /></>),
  play: <path d="m7 4 13 8-13 8z" />,
  stop: <rect x="6" y="6" width="12" height="12" rx="1.5" />,
  clock: (<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>),
  download: <path d="M12 3v12m0 0-4-4m4 4 4-4M4 21h16" />,
  check: <path d="m5 12 5 5 9-10" />,
  bolt: <path d="M13 2 4 14h7l-1 8 9-12h-7z" />,
  target: (<><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1" /></>),
  chart: <path d="M4 20V10M10 20V4M16 20v-8M22 20H2" />,
  list: <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />,
  alert: <path d="M12 3 2 21h20zM12 10v5M12 18h.01" />,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  external: <path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6" />,
  refresh: <path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />,
  layers: <path d="m12 3 9 5-9 5-9-5zM3 13l9 5 9-5" />,
  flask: <path d="M9 3h6M10 3v6L4 19a2 2 0 0 0 1.8 3h12.4a2 2 0 0 0 1.8-3l-6-10V3" />,
  home: <path d="m3 11 9-8 9 8M5 10v10h14V10" />,
  trophy: <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3" />,
  sparkle: <path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" />,
  trash: <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />,
  paste: <path d="M9 4h6v3H9zM7 5H5v16h14V5h-2M9 12h6M9 16h4" />,
  plus: <path d="M12 5v14M5 12h14" />,
  book: <path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 19V5M9 7h6" />,
  gauge: (
    <>
      <path d="M3.5 17a9 9 0 1 1 17 0" />
      <path d="M12 13.5 16 9" />
      <circle cx="12" cy="13.5" r="1.4" fill="currentColor" stroke="none" />
    </>
  ),
};

export function Icon({ name, className, size = 16 }: { name: keyof typeof ICONS | string; className?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={cn("shrink-0", className)} aria-hidden>
      {ICONS[name]}
    </svg>
  );
}

export function Spinner({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={cn("animate-spin", className)} fill="none">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity=".2" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function Button({
  children,
  onClick,
  variant = "ghost",
  className,
  disabled,
  title,
  type = "button",
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "primary" | "ghost" | "soft" | "danger" | "human";
  className?: string;
  disabled?: boolean;
  title?: string;
  type?: "button" | "submit";
}) {
  const styles = {
    primary: "bg-engine text-ink-950 hover:bg-teal-300 font-semibold shadow-[0_0_24px_-6px_rgba(45,212,191,0.6)]",
    human: "bg-human text-ink-950 hover:bg-violet-300 font-semibold shadow-[0_0_24px_-6px_rgba(167,139,250,0.6)]",
    soft: "bg-ink-600/70 hover:bg-ink-500 text-ink-50 border border-ink-400/30",
    ghost: "hover:bg-ink-600/60 text-ink-100",
    danger: "bg-bad/15 text-rose-300 hover:bg-bad/25 border border-bad/30",
  }[variant];
  return (
    <button
      type={type}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={cn("inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm transition disabled:opacity-40 disabled:pointer-events-none cursor-pointer", styles, className)}
    >
      {children}
    </button>
  );
}

export function Chip({ children, color, className, title }: { children: ReactNode; color?: string; className?: string; title?: string }) {
  return (
    <span
      title={title}
      className={cn("inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium leading-none border", className)}
      style={color ? { color, borderColor: color + "55", background: color + "18" } : { borderColor: "#434b6155", background: "#212634" }}
    >
      {children}
    </span>
  );
}

export function ClsBadge({ cls, size = 18 }: { cls: MoveClass; size?: number }) {
  const m = CLS[cls];
  return (
    <span
      className="inline-flex items-center justify-center rounded-full font-bold text-ink-950 leading-none"
      style={{ background: m.color, width: size, height: size, fontSize: size * 0.5 }}
      title={m.label}
    >
      {m.sym}
    </span>
  );
}

export function SectionTitle({ children, right, icon }: { children: ReactNode; right?: ReactNode; icon?: string }) {
  return (
    <div className="flex items-center justify-between mb-2.5">
      <h3 className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-200">
        {icon && <Icon name={icon} size={13} className="text-ink-300" />}
        {children}
      </h3>
      {right}
    </div>
  );
}

export function ProgressBar({ value, color = "#2dd4bf", className }: { value: number; color?: string; className?: string }) {
  return (
    <div className={cn("h-1.5 w-full overflow-hidden rounded-full bg-ink-600", className)}>
      <div className="h-full rounded-full transition-all duration-300" style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%`, background: color }} />
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string; icon?: string }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="flex gap-1 rounded-xl bg-ink-850/80 p-1 border border-ink-500/30">
      {tabs.map((t) => (
        <button
          key={t.id}
          onClick={() => onChange(t.id)}
          className={cn(
            "flex-1 flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium transition cursor-pointer",
            value === t.id ? "bg-ink-600 text-white shadow" : "text-ink-200 hover:text-white hover:bg-ink-700",
          )}
        >
          {t.icon && <Icon name={t.icon} size={14} />}
          {t.label}
        </button>
      ))}
    </div>
  );
}

export const fmtDate = (t: number) => new Date(t * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" });
export const fmtClock = (s?: number) => {
  if (s === undefined) return "";
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return `${m}:${sec < 10 ? "0" : ""}${s < 20 && m === 0 ? sec.toFixed(1) : Math.floor(sec)}`;
};
