// A context menu drawn in the app (design-preview/product-context-menu.html). Native menus on
// current macOS don't show item icons, and can't explain why an item is off, so the product menu
// uses this instead. Mouse and keyboard work as in a native menu: arrows move, → and ← open and
// close submenus, Return picks, Escape or a click elsewhere closes.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MenuIcon, MenuIconName } from "./menuIcons";

export type MenuSpec =
  | "-"
  | { head: string }
  | {
      text: string;
      icon?: MenuIconName;
      /** Shown after the text, e.g. "Changes waiting". */
      note?: string;
      /** Display only; the app's key handler does the work. */
      shortcut?: string;
      /** Why the item is off; a string disables it and becomes its tooltip. */
      off?: string | false;
      danger?: boolean;
      run?: () => void;
      items?: MenuSpec[];
    };

type Entry = Exclude<MenuSpec, "-" | { head: string }>;
const isEntry = (s: MenuSpec): s is Entry => s !== "-" && !("head" in s);
const usable = (s: MenuSpec) => isEntry(s) && !s.off;

export interface ContextMenuRequest {
  x: number;
  y: number;
  items: MenuSpec[];
}

export function ContextMenu({ request, onClose }: { request: ContextMenuRequest; onClose: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  // path[d] is the highlighted row at depth d; a submenu at depth d+1 is open when path is longer.
  const [path, setPath] = useState<number[]>([]);
  const timer = useRef<number>(undefined);

  const listAt = (depth: number, p = path): MenuSpec[] => {
    let list = request.items;
    for (let d = 0; d < depth; d++) {
      const item = list[p[d]];
      list = item && isEntry(item) ? item.items ?? [] : [];
    }
    return list;
  };

  function pick(item: Entry) {
    if (item.off) return;
    if (item.items) return;
    onClose();
    item.run?.();
  }

  // Close on a click elsewhere, Escape, losing focus or resizing; arrows and Return navigate.
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => {
      const depth = Math.max(path.length - 1, 0);
      const list = listAt(depth);
      const step = (dir: 1 | -1) => {
        let i = path[depth] ?? -1;
        for (let n = 0; n < list.length; n++) {
          i = (i + dir + list.length) % list.length;
          if (usable(list[i])) { setPath([...path.slice(0, depth), i]); return; }
        }
      };
      const current = list[path[depth]];
      if (e.key === "Escape") { e.preventDefault(); onClose(); }
      else if (e.key === "ArrowDown") { e.preventDefault(); step(1); }
      else if (e.key === "ArrowUp") { e.preventDefault(); step(-1); }
      else if (e.key === "ArrowRight" && current && isEntry(current) && current.items && !current.off) {
        e.preventDefault();
        const first = current.items.findIndex(usable);
        setPath([...path, first]);
      } else if (e.key === "ArrowLeft" && path.length > 1) { e.preventDefault(); setPath(path.slice(0, -1)); }
      else if ((e.key === "Enter" || e.key === " ") && current && isEntry(current)) {
        e.preventDefault();
        if (current.items && !current.off) setPath([...path, current.items.findIndex(usable)]);
        else pick(current);
      }
      e.stopPropagation();
    };
    const close = () => onClose();
    document.addEventListener("mousedown", down, true);
    document.addEventListener("keydown", key, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", down, true);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  });
  useEffect(() => () => window.clearTimeout(timer.current), []);

  // Hovering a row highlights it; a row with a submenu opens it after a moment, like macOS.
  function hover(depth: number, index: number, item: MenuSpec) {
    window.clearTimeout(timer.current);
    const next = [...path.slice(0, depth), index];
    setPath(next);
    if (isEntry(item) && item.items && !item.off) timer.current = window.setTimeout(() => setPath([...next, -1]), 120);
  }

  return (
    <div ref={root} onContextMenu={(e) => e.preventDefault()}>
      <MenuList items={request.items} depth={0} path={path} at={{ x: request.x, y: request.y }} onHover={hover} onPick={pick} />
    </div>
  );
}

function MenuList({ items, depth, path, at, onHover, onPick }: {
  items: MenuSpec[];
  depth: number;
  path: number[];
  /** Window position for the top menu; submenus sit next to their row. */
  at?: { x: number; y: number };
  onHover: (depth: number, index: number, item: MenuSpec) => void;
  onPick: (item: Entry) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left?: number; top?: number; flip?: boolean; shift?: number }>({});
  // Keep the menu inside the window: the top menu moves; a submenu opens to the left or moves up.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const margin = 6;
    if (at) {
      setPlace({
        left: Math.max(margin, Math.min(at.x, window.innerWidth - r.width - margin)),
        top: Math.max(margin, Math.min(at.y, window.innerHeight - r.height - margin)),
      });
    } else {
      setPlace({
        flip: r.right > window.innerWidth - margin,
        shift: Math.min(0, window.innerHeight - margin - r.bottom),
      });
    }
  }, [at?.x, at?.y]);

  const style: React.CSSProperties = at
    ? { left: place.left ?? at.x, top: place.top ?? at.y, visibility: place.left === undefined ? "hidden" : undefined }
    : { marginTop: place.shift };
  return (
    <div ref={box} className={`cmenu ${at ? "root" : "sub"} ${place.flip ? "flip" : ""}`} style={style} role="menu">
      {items.map((item, i) => {
        if (item === "-") return <div key={i} className="csep" role="separator" />;
        if ("head" in item) return <div key={i} className="chead">{item.head}</div>;
        const hot = path[depth] === i;
        const open = hot && !!item.items && !item.off && path.length > depth + 1;
        return (
          <div key={i} role="menuitem" aria-disabled={!!item.off} aria-haspopup={item.items ? "menu" : undefined} title={item.off || undefined}
            className={`citem ${hot && !item.off ? "hot" : ""} ${item.off ? "off" : ""} ${item.danger ? "danger" : ""}`}
            onMouseEnter={() => onHover(depth, i, item)} onClick={() => onPick(item)}>
            <span className="ic">{item.icon && <MenuIcon name={item.icon} />}</span>
            <span className="tx">{item.text}{item.note && <span className="note"> · {item.note}</span>}</span>
            {item.items ? <span className="arrow">›</span> : item.shortcut && <span className="kb">{item.shortcut}</span>}
            {open && <MenuList items={item.items!} depth={depth + 1} path={path} onHover={onHover} onPick={onPick} />}
          </div>
        );
      })}
    </div>
  );
}
