// Find Action (research P3 #26): ⌘K lists every command for where you are, filtered as you type.
import { useEffect, useMemo, useRef, useState } from "react";
import type { MenuSpec } from "./ContextMenu";
import { filterItems } from "./paletteFilter";
export { filterItems };

import type { PaletteItem } from "./paletteFilter";
export type { PaletteItem };

/** Every runnable entry of a menu, submenus as "Parent › Child". */
export function flattenMenu(items: MenuSpec[], group: string, prefix = ""): PaletteItem[] {
  return items.flatMap((m): PaletteItem[] => {
    if (m === "-" || "head" in m) return [];
    const text = prefix + m.text.replace(/…$/, "");
    if (m.items) return flattenMenu(m.items, group, `${text} › `);
    return m.run ? [{ id: `${group}:${text}`, text, group, shortcut: m.shortcut, off: m.off, run: m.run }] : [];
  });
}

export function CommandPalette({ items, onClose }: { items: PaletteItem[]; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => filterItems(items, query), [items, query]);
  useEffect(() => setAt(0), [query]);
  useEffect(() => { list.current?.querySelector(".pi.on")?.scrollIntoView({ block: "nearest" }); }, [at]);
  const run = (i: PaletteItem | undefined) => { if (!i || i.off) return; onClose(); i.run(); };
  return (
    <div className="palette-scrim" onMouseDown={onClose}>
      <div className="palette" role="dialog" aria-label="Find Action" onMouseDown={(e) => e.stopPropagation()}>
        <input autoFocus className="palette-q" placeholder="Find an action or product…" value={query} aria-label="Find an action" role="combobox" aria-expanded aria-controls="palette-list"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") { e.preventDefault(); onClose(); }
            else if (e.key === "ArrowDown") { e.preventDefault(); setAt((a) => Math.min(shown.length - 1, a + 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setAt((a) => Math.max(0, a - 1)); }
            else if (e.key === "Enter") { e.preventDefault(); run(shown[at]); }
          }} />
        <div className="palette-list" id="palette-list" role="listbox" ref={list}>
          {shown.length === 0 && <div className="pi-empty">No action matches “{query}”.</div>}
          {shown.map((i, n) => (
            <div key={i.id} role="option" aria-selected={n === at} aria-disabled={!!i.off} title={i.off || undefined}
              className={`pi${n === at ? " on" : ""}${i.off ? " off" : ""}`} onMouseMove={() => setAt(n)} onClick={() => run(i)}>
              <span className="pi-text">{i.text}</span><span className="pi-group">{i.group}</span>{i.shortcut && <kbd>{i.shortcut}</kbd>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
