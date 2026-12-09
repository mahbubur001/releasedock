import { useRef, useState, useLayoutEffect, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { clampPane, resizeColumn } from "./resizeMath";

const HIDDEN_COLUMN = 90;

function read<T>(key: string): T | undefined {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : undefined; } catch { return undefined; }
}
function save(key: string, value: unknown) {
  try { if (value === undefined) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); } catch { /* not remembered, still works */ }
}

/** Drag handle between a split's list and its `.detail` pane, placed right before the pane. The width lives in
 *  `--detail-w` on the split so dragging doesn't re-render a long list. Double-click goes back to the default. */
export function PaneSplitter({ id }: { id: string }) {
  const key = `rd.split.${id}`;
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; w: number } | null>(null);
  const split = () => ref.current?.parentElement;
  const pane = () => ref.current?.nextElementSibling?.getBoundingClientRect().width ?? 0;
  const apply = (w: number | undefined) => {
    if (w == null) split()?.style.removeProperty("--detail-w");
    else split()?.style.setProperty("--detail-w", `${clampPane(w, split()?.clientWidth ?? 0)}px`);
  };
  useLayoutEffect(() => apply(read<number>(key)), [key]);

  const end = () => { if (drag.current) { drag.current = null; save(key, Math.round(pane())); } };
  return (
    <div ref={ref} className="pane-split" role="separator" aria-orientation="vertical" aria-label="Resize the detail pane" tabIndex={0}
      onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, w: pane() };
      }}
      onPointerMove={(e) => { if (drag.current) apply(drag.current.w - (e.clientX - drag.current.x)); }}
      onPointerUp={end} onLostPointerCapture={end}
      onDoubleClick={() => { apply(undefined); save(key, undefined); }}
      onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
        const step = e.key === "ArrowLeft" ? 16 : e.key === "ArrowRight" ? -16 : 0;
        if (!step) return;
        e.preventDefault();
        apply(pane() + step);
        save(key, Math.round(pane()));
      }} />
  );
}

/** Resizable table columns. Until the first drag the table sizes itself; dragging freezes every column at its
 *  width (fixed layout) and the last column takes what's left. Widths are painted straight onto the header while
 *  dragging, so long tables don't re-render on every move. Double-click a grip to go back. */
export function useColumnWidths(id: string, columns: number) {
  const key = `rd.columns.${id}`;
  const [widths, setWidths] = useState<number[] | undefined>(() => {
    const stored = read<number[]>(key);
    return Array.isArray(stored) && stored.length === columns ? stored : undefined;
  });
  const ref = useRef<HTMLTableElement>(null);
  const drag = useRef<{ index: number; x: number; start: number[]; last?: number[] } | null>(null);

  const cells = () => [...(ref.current?.tHead?.rows[0]?.cells ?? [])];
  const measure = () => cells().map((c) => Math.round(c.getBoundingClientRect().width) || HIDDEN_COLUMN);
  const total = (w: number[]) => w.reduce((a, b) => a + b, 0);
  const paint = (w: number[]) => {
    const t = ref.current;
    if (!t) return;
    t.classList.add("sized");
    t.style.tableLayout = "fixed";
    t.style.minWidth = `${total(w)}px`;
    cells().forEach((c, i) => { if (i < w.length - 1) c.style.width = `${w[i]}px`; });
  };
  const end = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.last) { setWidths(d.last); save(key, d.last); }
  };

  return {
    ref,
    sized: !!widths,
    tableStyle: widths ? ({ tableLayout: "fixed", minWidth: total(widths) } as CSSProperties) : undefined,
    width: (i: number): CSSProperties | undefined => (widths && i < widths.length - 1 ? { width: widths[i] } : undefined),
    grip: (i: number) => (
      <span className="col-grip" aria-hidden
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { index: i, x: e.clientX, start: widths ?? measure() };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          d.last = resizeColumn(d.start, d.index, e.clientX - d.x);
          paint(d.last);
        }}
        onPointerUp={end} onLostPointerCapture={end}
        onDoubleClick={() => { setWidths(undefined); save(key, undefined); }} />
    ),
  };
}
