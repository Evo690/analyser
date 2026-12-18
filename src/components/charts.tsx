import { useRef, type PointerEvent as RPointerEvent } from "react";
import type { MoveClass, MoveReview } from "@/lib/analysis";
import { CLS } from "./ui";

/* ───────────── Eval graph (clickable / scrubbable) ───────────── */
export function EvalGraph({
  values,
  maiaValues,
  current,
  onSelect,
  moves,
  height = 110,
}: {
  values: number[];
  maiaValues?: (number | null)[];
  current: number;
  onSelect: (ply: number) => void;
  moves: MoveReview[];
  height?: number;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const W = 400;
  const H = height;
  const n = Math.max(1, values.length - 1);
  const x = (i: number) => (i / n) * W;
  const y = (wp: number) => H - (wp / 100) * H;
  const area = values.length ? `M0,${H} ` + values.map((v, i) => `L${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ") + ` L${W},${H} Z` : "";
  const line = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const maiaPts = (maiaValues ?? []).map((v, i) => (v === null ? null : [x(i), y(v)] as const));
  let maiaPath = "";
  let pen = false;
  maiaPts.forEach((p) => {
    if (!p) pen = false;
    else {
      maiaPath += `${pen ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)} `;
      pen = true;
    }
  });

  const pick = (e: RPointerEvent) => {
    const rect = ref.current!.getBoundingClientRect();
    const t = (e.clientX - rect.left) / rect.width;
    onSelect(Math.max(0, Math.min(values.length - 1, Math.round(t * n))));
  };

  return (
    <svg
      ref={ref}
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className="w-full cursor-crosshair touch-none rounded-lg bg-ink-850 ring-1 ring-ink-500/30"
      style={{ height }}
      onPointerDown={(e) => {
        (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
        pick(e);
      }}
      onPointerMove={(e) => e.buttons === 1 && pick(e)}
    >
      <defs>
        <linearGradient id="evg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e8ebf2" stopOpacity="0.55" />
          <stop offset="1" stopColor="#e8ebf2" stopOpacity="0.12" />
        </linearGradient>
      </defs>
      <path d={area} fill="url(#evg)" />
      <path d={line} fill="none" stroke="#e8ebf2" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
      <line x1="0" x2={W} y1={H / 2} y2={H / 2} stroke="#2dd4bf" strokeOpacity="0.5" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
      {maiaPath && <path d={maiaPath} fill="none" stroke="#a78bfa" strokeWidth="1.6" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />}
      {moves
        .filter((m) => m.cls === "blunder" || m.cls === "mistake" || m.cls === "brilliant" || m.cls === "great")
        .map((m) => (
          <circle key={m.ply} cx={x(m.ply + 1)} cy={y(values[m.ply + 1] ?? 50)} r={m.cls === "blunder" || m.cls === "brilliant" ? 3.2 : 2.4} fill={CLS[m.cls].color} stroke="#0a0c11" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        ))}
      <line x1={x(current)} x2={x(current)} y1="0" y2={H} stroke="#fbbf24" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/* ───────────── Accuracy ring ───────────── */
export function Ring({ value, size = 84, color = "#2dd4bf", label }: { value: number; size?: number; color?: string; label?: string }) {
  const r = size / 2 - 7;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} stroke="#212634" strokeWidth="7" fill="none" />
        <circle cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth="7" fill="none" strokeLinecap="round" strokeDasharray={`${(v / 100) * c} ${c}`} style={{ transition: "stroke-dasharray .6s ease" }} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="mono text-lg font-semibold leading-none">{v.toFixed(0)}</span>
        {label && <span className="mt-0.5 text-[9px] uppercase tracking-wider text-ink-300">{label}</span>}
      </div>
    </div>
  );
}

/* ───────────── Horizontal bar row ───────────── */
export function BarRow({ label, value, max = 100, color = "#2dd4bf", right, labelW = "w-20", rightW = "w-12" }: { label: string; value: number; max?: number; color?: string; right?: string; labelW?: string; rightW?: string }) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className={`${labelW} shrink-0 text-ink-200`}>{label}</span>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-ink-600">
        <div className="h-full rounded-full transition-all duration-500" style={{ width: `${Math.max(0, Math.min(1, value / max)) * 100}%`, background: color }} />
      </div>
      <span className={`mono ${rightW} shrink-0 whitespace-nowrap text-right text-ink-50`}>{right ?? value.toFixed(0)}</span>
    </div>
  );
}

/* ───────────── Trend (accuracy over games) ───────────── */
export function TrendChart({ data, onSelect, height = 150 }: { data: { id: string; acc: number; res: "win" | "loss" | "draw" }[]; onSelect?: (id: string) => void; height?: number }) {
  const W = 500, H = height, P = 14;
  if (!data.length) return null;
  const lo = Math.max(0, Math.min(...data.map((d) => d.acc)) - 8);
  const hi = Math.min(100, Math.max(...data.map((d) => d.acc)) + 5);
  const x = (i: number) => P + (data.length === 1 ? (W - 2 * P) / 2 : (i / (data.length - 1)) * (W - 2 * P));
  const y = (v: number) => H - P - ((v - lo) / Math.max(1, hi - lo)) * (H - 2 * P);
  const ma = data.map((_, i) => {
    const s = data.slice(Math.max(0, i - 3), i + 1);
    return s.reduce((a, b) => a + b.acc, 0) / s.length;
  });
  const col = { win: "#4ade80", loss: "#f43f5e", draw: "#94a3b8" };
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height }}>
      {[0, 0.5, 1].map((t) => (
        <g key={t}>
          <line x1={P} x2={W - P} y1={y(lo + (hi - lo) * t)} y2={y(lo + (hi - lo) * t)} stroke="#212634" />
          <text x={W - P} y={y(lo + (hi - lo) * t) - 3} fill="#6b748c" fontSize="9" textAnchor="end">
            {(lo + (hi - lo) * t).toFixed(0)}
          </text>
        </g>
      ))}
      <path d={ma.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join(" ")} fill="none" stroke="#2dd4bf" strokeWidth="2" strokeLinejoin="round" />
      {data.map((d, i) => (
        <circle key={d.id} cx={x(i)} cy={y(d.acc)} r="4" fill={col[d.res]} stroke="#0a0c11" strokeWidth="1.5" className={onSelect ? "cursor-pointer" : ""} onClick={() => onSelect?.(d.id)}>
          <title>{`${d.acc.toFixed(1)}% · ${d.res}`}</title>
        </circle>
      ))}
    </svg>
  );
}

/* ───────────── Radar ───────────── */
export function Radar({ axes, size = 260 }: { axes: { label: string; value: number | null }[]; size?: number }) {
  const c = size / 2, R = size / 2 - 54;
  const n = axes.length;
  const pt = (i: number, v: number) => {
    const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
    return [c + Math.cos(a) * R * v, c + Math.sin(a) * R * v] as const;
  };
  const poly = (v: number) => axes.map((_, i) => pt(i, v).join(",")).join(" ");
  const shape = axes.map((a, i) => pt(i, Math.max(0.04, (a.value ?? 0) / 100)).join(",")).join(" ");
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="mx-auto w-full max-w-[300px]">
      {[0.25, 0.5, 0.75, 1].map((v) => (
        <polygon key={v} points={poly(v)} fill="none" stroke="#2c3243" strokeWidth="1" />
      ))}
      {axes.map((_, i) => {
        const [x, y] = pt(i, 1);
        return <line key={i} x1={c} y1={c} x2={x} y2={y} stroke="#2c3243" />;
      })}
      <polygon points={shape} fill="rgba(45,212,191,.22)" stroke="#2dd4bf" strokeWidth="2" strokeLinejoin="round" />
      {axes.map((a, i) => {
        const [x, y] = pt(i, 1.2);
        const [vx, vy] = pt(i, Math.max(0.04, (a.value ?? 0) / 100));
        return (
          <g key={a.label}>
            <circle cx={vx} cy={vy} r="3" fill="#2dd4bf" />
            <text x={x} y={y} fill="#98a1b6" fontSize="10" textAnchor="middle" dominantBaseline="middle">
              {a.label}
            </text>
            <text x={x} y={y + 11} fill="#e8ebf2" fontSize="10" fontWeight="600" textAnchor="middle" dominantBaseline="middle">
              {a.value === null ? "–" : a.value.toFixed(0)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/* ───────────── Maia rating fingerprint ───────────── */
export function Fingerprint({ fit, rating, fitElo }: { fit: { elo: number; ll: number }[]; rating: number; fitElo?: number }) {
  const W = 320, H = 120, P = 18;
  const lo = Math.min(...fit.map((f) => f.ll)), hi = Math.max(...fit.map((f) => f.ll));
  const e0 = fit[0].elo, e1 = fit[fit.length - 1].elo;
  const x = (e: number) => P + ((e - e0) / (e1 - e0)) * (W - 2 * P);
  const y = (v: number) => H - P - ((v - lo) / Math.max(1e-6, hi - lo)) * (H - 2 * P - 8);
  const path = fit.map((f, i) => `${i ? "L" : "M"}${x(f.elo)},${y(f.ll)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full">
      <path d={`${path} L${x(e1)},${H - P} L${x(e0)},${H - P} Z`} fill="rgba(167,139,250,.14)" />
      <path d={path} fill="none" stroke="#a78bfa" strokeWidth="2.2" strokeLinejoin="round" />
      {fit.map((f) => (
        <g key={f.elo}>
          <circle cx={x(f.elo)} cy={y(f.ll)} r="3" fill="#a78bfa" />
          <text x={x(f.elo)} y={H - 4} fill="#6b748c" fontSize="9" textAnchor="middle">
            {f.elo}
          </text>
        </g>
      ))}
      {rating >= e0 - 100 && rating <= e1 + 100 && (
        <g>
          <line x1={x(Math.max(e0 - 60, Math.min(e1 + 60, rating)))} x2={x(Math.max(e0 - 60, Math.min(e1 + 60, rating)))} y1="6" y2={H - P} stroke="#fbbf24" strokeDasharray="3 3" />
          <text x={x(Math.max(e0 - 60, Math.min(e1 + 60, rating))) + 3} y="12" fill="#fbbf24" fontSize="9">
            rating {rating}
          </text>
        </g>
      )}
      {fitElo && (
        <g>
          <line x1={x(fitElo)} x2={x(fitElo)} y1="14" y2={H - P} stroke="#2dd4bf" />
          <text x={x(fitElo)} y="10" fill="#2dd4bf" fontSize="9" fontWeight="600" textAnchor="middle">
            fit {fitElo}
          </text>
        </g>
      )}
    </svg>
  );
}

/* ───────────── Time usage ───────────── */
export function TimeBars({ moves }: { moves: MoveReview[] }) {
  const W = 400, H = 120, mid = H / 2;
  const withTime = moves.filter((m) => m.timeSpent !== undefined);
  if (!withTime.length) return <p className="text-xs text-ink-300">No clock data for this game.</p>;
  const maxT = Math.max(5, ...withTime.map((m) => Math.min(m.timeSpent!, 60)));
  const bw = Math.max(1.5, (W / Math.max(1, moves.length)) * 0.78);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded-lg bg-ink-850 ring-1 ring-ink-500/30" preserveAspectRatio="none" style={{ height: H }}>
      <line x1="0" x2={W} y1={mid} y2={mid} stroke="#2c3243" />
      {moves.map((m) => {
        if (m.timeSpent === undefined) return null;
        const h = (Math.min(m.timeSpent, 60) / maxT) * (mid - 4);
        const cx = ((m.ply + 0.5) / moves.length) * W;
        const bad = (m.cls as MoveClass) === "blunder" || m.cls === "mistake";
        const color = bad ? CLS[m.cls].color : m.lowTime ? "#64748b" : m.color === "w" ? "#cbd5e1" : "#7c8aa5";
        return <rect key={m.ply} x={cx - bw / 2} width={bw} y={m.color === "w" ? mid - h : mid} height={Math.max(1, h)} fill={color} rx="0.8" />;
      })}
    </svg>
  );
}
