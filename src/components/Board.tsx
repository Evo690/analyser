import { memo, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { Chess } from "chess.js";
import { PIECE_URLS } from "@/lib/pieces";

export interface Arrow {
  from: string;
  to: string;
  color: string;
  width?: number; // 0..1
  opacity?: number;
}

export interface BoardProps {
  fen: string;
  flipped?: boolean;
  lastMove?: { from: string; to: string } | null;
  arrows?: Arrow[];
  interactive?: boolean;
  onMove?: (from: string, to: string, promotion?: string) => void;
  badge?: { square: string; color: string; label: string } | null;
}

interface PieceItem {
  id: number;
  type: string; // e.g. wK
  sq: string;
}

let nextId = 1;

function parseFen(fen: string): Map<string, string> {
  const m = new Map<string, string>();
  const rows = fen.split(" ")[0].split("/");
  rows.forEach((row, r) => {
    let f = 0;
    for (const ch of row) {
      const n = parseInt(ch);
      if (!Number.isNaN(n)) f += n;
      else {
        m.set("abcdefgh"[f] + (8 - r), (ch === ch.toUpperCase() ? "w" : "b") + ch.toUpperCase());
        f++;
      }
    }
  });
  return m;
}

const sqXY = (sq: string, flipped: boolean) => {
  const f = sq.charCodeAt(0) - 97;
  const r = parseInt(sq[1]) - 1;
  return { x: flipped ? 7 - f : f, y: flipped ? r : 7 - r };
};

function BoardImpl({ fen, flipped = false, lastMove, arrows = [], interactive = false, onMove, badge }: BoardProps) {
  const ref = useRef<HTMLDivElement>(null);
  const prev = useRef<PieceItem[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ from: string; x: number; y: number; moved: boolean; type: string } | null>(null);
  const [promo, setPromo] = useState<{ from: string; to: string } | null>(null);

  const turn = fen.split(" ")[1] === "b" ? "b" : "w";

  // stable piece identities so pieces slide between squares
  const pieces = useMemo(() => {
    const board = parseFen(fen);
    const old = prev.current;
    const kept: PieceItem[] = [];
    const usedOld = new Set<number>();
    for (const [sq, type] of board) {
      const o = old.find((p) => p.sq === sq && p.type === type);
      if (o) {
        kept.push({ ...o });
        usedOld.add(o.id);
      } else kept.push({ id: -1, type, sq });
    }
    for (const p of kept) {
      if (p.id !== -1) continue;
      const cand = old.find((o) => !usedOld.has(o.id) && o.type === p.type && board.get(o.sq) !== o.type);
      if (cand) {
        p.id = cand.id;
        usedOld.add(cand.id);
      } else p.id = nextId++;
    }
    prev.current = kept;
    return kept;
  }, [fen]);

  const chess = useMemo(() => {
    try {
      return new Chess(fen);
    } catch {
      return null;
    }
  }, [fen]);

  const legalFrom = useMemo(() => {
    const map = new Map<string, string[]>();
    if (!chess || !interactive) return map;
    for (const m of chess.moves({ verbose: true })) {
      const arr = map.get(m.from) ?? [];
      arr.push(m.to);
      map.set(m.from, arr);
    }
    return map;
  }, [chess, interactive]);

  const checkSq = useMemo(() => {
    if (!chess || !chess.inCheck()) return null;
    return pieces.find((p) => p.type === turn + "K")?.sq ?? null;
  }, [chess, pieces, turn]);

  const squareAt = (clientX: number, clientY: number): string | null => {
    const el = ref.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const x = Math.floor(((clientX - rect.left) / rect.width) * 8);
    const y = Math.floor(((clientY - rect.top) / rect.height) * 8);
    if (x < 0 || x > 7 || y < 0 || y > 7) return null;
    const f = flipped ? 7 - x : x;
    const r = flipped ? y : 7 - y;
    return "abcdefgh"[f] + (r + 1);
  };

  const attempt = (from: string, to: string) => {
    if (!onMove) return;
    const targets = legalFrom.get(from);
    if (!targets?.includes(to)) return;
    const piece = chess?.get(from as never);
    if (piece?.type === "p" && (to[1] === "8" || to[1] === "1")) {
      setPromo({ from, to });
      return;
    }
    onMove(from, to);
  };

  const onDown = (e: RPointerEvent) => {
    if (!interactive || promo) return;
    const sq = squareAt(e.clientX, e.clientY);
    if (!sq) return;
    const piece = pieces.find((p) => p.sq === sq);
    if (selected && legalFrom.get(selected)?.includes(sq)) {
      attempt(selected, sq);
      setSelected(null);
      return;
    }
    if (piece && piece.type[0] === turn && legalFrom.has(sq)) {
      setSelected(sq);
      setDrag({ from: sq, x: e.clientX, y: e.clientY, moved: false, type: piece.type });
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } else setSelected(null);
  };
  const onMovePtr = (e: RPointerEvent) => {
    if (!drag) return;
    const moved = drag.moved || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 5;
    setDrag({ ...drag, moved, x: moved ? e.clientX : drag.x, y: moved ? e.clientY : drag.y });
  };
  const onUp = (e: RPointerEvent) => {
    if (!drag) return;
    const to = squareAt(e.clientX, e.clientY);
    const d = drag;
    setDrag(null);
    if (d.moved && to && to !== d.from) {
      setSelected(null);
      attempt(d.from, to);
    }
  };

  const dragRect = ref.current?.getBoundingClientRect();
  const sqSize = dragRect ? dragRect.width / 8 : 0;

  const squares = [];
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      const f = flipped ? 7 - x : x;
      const r = flipped ? y : 7 - y;
      const sq = "abcdefgh"[f] + (r + 1);
      const light = (f + r) % 2 === 1;
      const isLast = lastMove && (lastMove.from === sq || lastMove.to === sq);
      const isSel = selected === sq;
      const target = selected && legalFrom.get(selected)?.includes(sq);
      const occupied = pieces.some((p) => p.sq === sq);
      squares.push(
        <div key={sq} className={`relative ${light ? "board-light" : "board-dark"}`}>
          {isLast && <div className="absolute inset-0 bg-amber-300/40" />}
          {isSel && <div className="absolute inset-0 bg-emerald-300/40" />}
          {checkSq === sq && <div className="absolute inset-0" style={{ background: "radial-gradient(circle, rgba(244,63,94,.85) 0%, rgba(244,63,94,0) 70%)" }} />}
          {target && (occupied ? <div className="absolute inset-0 rounded-full border-[5px] border-black/25" /> : <div className="absolute left-1/2 top-1/2 h-[28%] w-[28%] -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/25" />)}
          {x === 0 && <span className={`absolute left-[3px] top-[1px] text-[10px] font-semibold leading-none ${light ? "text-[#8b5e3c]" : "text-[#f8f1e8]"}`}>{r + 1}</span>}
          {y === 7 && <span className={`absolute right-[3px] bottom-[2px] text-[10px] font-semibold leading-none ${light ? "text-[#8b5e3c]" : "text-[#f8f1e8]"}`}>{"abcdefgh"[f]}</span>}
        </div>,
      );
    }

  const arrowEls = arrows.map((a, i) => {
    const p1 = sqXY(a.from, flipped), p2 = sqXY(a.to, flipped);
    const x1 = p1.x + 0.5, y1 = p1.y + 0.5, x2 = p2.x + 0.5, y2 = p2.y + 0.5;
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const w = 0.09 + (a.width ?? 0.5) * 0.13;
    const head = w * 2.6;
    const bx = x2 - ux * head * 0.95, by = y2 - uy * head * 0.95;
    const sx = x1 + ux * 0.22, sy = y1 + uy * 0.22;
    return (
      <g key={i} opacity={a.opacity ?? 0.85}>
        <line x1={sx} y1={sy} x2={bx} y2={by} stroke={a.color} strokeWidth={w} strokeLinecap="round" />
        <polygon points={`${x2 - ux * 0.06},${y2 - uy * 0.06} ${bx - uy * head * 0.62},${by + ux * head * 0.62} ${bx + uy * head * 0.62},${by - ux * head * 0.62}`} fill={a.color} />
      </g>
    );
  });

  return (
    <div
      ref={ref}
      className="relative aspect-square w-full select-none overflow-hidden rounded-lg shadow-[0_12px_36px_-18px_rgba(0,0,0,0.35)] ring-1 ring-black/15 touch-none"
      onPointerDown={onDown}
      onPointerMove={onMovePtr}
      onPointerUp={onUp}
      onPointerCancel={() => setDrag(null)}
      style={{ cursor: interactive ? "pointer" : "default" }}
    >
      <div className="absolute inset-0 grid grid-cols-8 grid-rows-8">{squares}</div>

      {pieces.map((p) => {
        const { x, y } = sqXY(p.sq, flipped);
        const dragging = drag?.moved && drag.from === p.sq;
        return (
          <img
            key={p.id}
            src={PIECE_URLS[p.type]}
            alt=""
            draggable={false}
            className="pointer-events-none absolute left-0 top-0"
            style={{
              width: "12.5%",
              height: "12.5%",
              transform: `translate(${x * 100}%, ${y * 100}%)`,
              transition: "transform 160ms cubic-bezier(.3,.7,.3,1)",
              opacity: dragging ? 0.35 : 1,
              zIndex: 2,
            }}
          />
        );
      })}

      <svg className="pointer-events-none absolute inset-0" style={{ zIndex: 3 }} viewBox="0 0 8 8">
        {arrowEls}
      </svg>

      {badge &&
        (() => {
          const { x, y } = sqXY(badge.square, flipped);
          return (
            <div
              className="pointer-events-none absolute flex items-center justify-center rounded-full text-[11px] font-extrabold text-ink-950 shadow-lg ring-2 ring-ink-950/40"
              style={{ left: `${(x + 1) * 12.5}%`, top: `${y * 12.5}%`, width: "4.6%", height: "4.6%", minWidth: 18, minHeight: 18, transform: "translate(-108%, 8%)", background: badge.color, zIndex: 4 }}
            >
              {badge.label}
            </div>
          );
        })()}

      {drag?.moved && sqSize > 0 && dragRect && (
        <img
          src={PIECE_URLS[drag.type]}
          alt=""
          draggable={false}
          className="pointer-events-none fixed left-0 top-0"
          style={{ width: sqSize * 1.15, height: sqSize * 1.15, transform: `translate(${drag.x - sqSize * 0.575}px, ${drag.y - sqSize * 0.575}px)`, zIndex: 50 }}
        />
      )}

      {promo && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/55 backdrop-blur-[2px]" onPointerDown={(e) => e.stopPropagation()}>
          <div className="flex gap-2 rounded-xl bg-ink-800 p-3 shadow-2xl ring-1 ring-ink-400/40">
            {["q", "n", "r", "b"].map((t) => (
              <button
                key={t}
                className="h-16 w-16 cursor-pointer rounded-lg bg-ink-600 p-1 hover:bg-ink-500"
                onClick={() => {
                  onMove?.(promo.from, promo.to, t);
                  setPromo(null);
                  setSelected(null);
                }}
              >
                <img src={PIECE_URLS[turn + t.toUpperCase()]} alt={t} className="h-full w-full" />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export const Board = memo(BoardImpl);
