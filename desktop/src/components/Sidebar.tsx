import { useEffect, useMemo, useRef, useState } from "react";
import { AppInfo, Product, ReleaseRow, settingsApi, SvnStatus } from "../api";
import { GearIcon, HistoryIcon, OverviewIcon, PlusIcon, ReleaseIcon } from "./Icons";
import { ProductIcon } from "./ProductIcon";
import { groupProblem, GroupState, orderedIds, placeAt, sidebarGroups } from "./groupOps";
import appIcon from "../../src-tauri/icons/128x128.png";
import type { Selection } from "../App";

interface Props {
  products: Product[];
  selection: Selection;
  onSelect: (selection: Selection) => void;
  svn?: SvnStatus;
  info?: AppInfo;
  onAddProduct: () => void;
  /** For Swift's badges: releases waiting for approval, and recoveries. */
  releases: ReleaseRow[];
  /** Right-click: the product menu (components/productMenu.ts), or the bulk menu for a multi-selection. */
  onProductMenu: (event: React.MouseEvent, product: Product) => void;
  /** The product whose menu is open, outlined like a native context-menu target. */
  menuTarget?: string;
  /** Products picked with ⌘-click (Ctrl-click on Windows and Linux) for bulk actions. */
  multi: Set<string>;
  onMultiChange: (ids: Set<string>) => void;
  /** Status at a glance (research P1 #1): local changes, unread commits, server ahead, server unreachable. */
  marks?: (productId: string) => RowMarks;
  /** The product New Release is showing: a grey row with ✈︎ while New Release is selected (design-preview/sidebar-release-target.html). */
  releaseTarget?: string;
  /** Right-click outside a product row: the sidebar menu (components/sidebarMenu.ts). */
  onSidebarMenu: (event: React.MouseEvent, groups: SidebarGroups) => void;
  /** The groups in order, empty ones included (design-preview/sidebar-groups.html). */
  groupOrder: string[];
  /** The products in the order they were dragged into (design-preview/sidebar-reorder.html). */
  productOrder: string[];
  /** Right-click on a group heading: the group menu. */
  onGroupMenu: (event: React.MouseEvent, group: GroupInfo) => void;
  /** The group whose heading menu is open. */
  menuGroup?: string;
  /** Products dropped on a group, out of their group ("none"), on the new-group area ("new"), or before or after a product. */
  onDrop: (ids: string[], target: DropTarget) => void;
  /** The group whose name is being edited, and the end of the edit (`to` undefined: cancelled). */
  renaming?: string;
  onRenameStart: (group: string) => void;
  onRenameEnd: (from: string, to?: string) => void;
}

/** The sidebar's groups, for Expand All Groups and Collapse All Groups. */
export interface SidebarGroups { count: number; collapsed: number; setAll: (open: boolean) => void }
/** A group heading's menu: what it needs to know and do. */
export interface GroupInfo { name: string; ids: string[]; collapsed: boolean; index: number; total: number; toggle: () => void }
export type DropTarget = { group: string } | { at: string; side: "before" | "after" } | "none" | "new";

/** Drop targets as `data-drop` keys: "none", "new", "group:<name>" or "at:<product id>:before|after". */
const dropTarget = (key: string): DropTarget => {
  if (key === "none" || key === "new") return key;
  if (key.startsWith("at:")) { const [, at, side] = key.split(":"); return { at, side: side === "after" ? "after" : "before" }; }
  return { group: key.slice(6) };
};
/** Holding a drag over a closed group this long opens it, like a folder in Finder. */
const SPRING_MS = 750;

export function Sidebar({ products, selection, onSelect, svn, info, onAddProduct, releases, onProductMenu, menuTarget, multi, onMultiChange, marks, releaseTarget, onSidebarMenu,
  groupOrder, productOrder, onGroupMenu, menuGroup, onDrop, renaming, onRenameStart, onRenameEnd }: Props) {
  // Swift `Sidebar.badge`: New Release counts releases awaiting approval, History counts recoveries.
  const badges: Partial<Record<Selection["kind"], number>> = {
    newRelease: releases.filter((r) => r.state === "previewed" || r.state === "approved").length,
    history: releases.filter((r) => r.state === "recoveryRequired").length,
  };
  // The New Release badge says which products it counts (design-preview/release-identity.html).
  const waiting = releases.filter((r) => r.state === "previewed" || r.state === "approved");
  const tips: Partial<Record<Selection["kind"], string>> = {
    newRelease: waiting.length ? `Waiting for approval: ${waiting.map((r) => `${shortName(r.productName)}${r.version ? ` ${r.version}` : ""}`).join(", ")}` : undefined,
  };
  // Filter products (⌘F): matching groups open while it has text; empty groups hide.
  const [filter, setFilter] = useState("");
  const filterField = useRef<HTMLInputElement>(null);
  const query = filter.trim().toLowerCase();
  const matches = (p: Product) => !query || p.name.toLowerCase().includes(query) || p.slug.toLowerCase().includes(query);
  // Groups (research feature #21): products without a group first, then the groups in their saved order;
  // a group's open or closed state is remembered on this computer.
  const layout: GroupState = useMemo(() => ({ products: products.map((p) => (p.group ? { id: p.id, group: p.group } : { id: p.id })), order: groupOrder, productOrder }),
    [products, groupOrder, productOrder]);
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const groups = useMemo(() => sidebarGroups(layout).map((g) => ({ name: g.name, items: g.ids.map((id) => byId.get(id)!).filter(Boolean) })), [layout, byId]);
  const loose = orderedIds(layout).map((id) => byId.get(id)!).filter((p) => p && !p.group);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem("rd.sidebar.collapsedGroups") ?? "[]")); } catch { return new Set(); }
  });
  const saveCollapsed = (next: Set<string>) => { localStorage.setItem("rd.sidebar.collapsedGroups", JSON.stringify([...next])); return next; };
  const toggleGroup = (name: string) => setCollapsed((c) => {
    const next = new Set(c);
    if (next.has(name)) next.delete(name); else next.add(name);
    return saveCollapsed(next);
  });
  // A group that appears (just made, or renamed) starts open, even if an old group of that name was closed.
  const knownGroups = useRef<string[]>(undefined);
  useEffect(() => {
    if (!products.length) return; // not loaded yet
    const names = groups.map((g) => g.name);
    const before = knownGroups.current;
    knownGroups.current = names;
    if (!before) return;
    const added = names.filter((n) => !before.includes(n) && collapsed.has(n));
    if (added.length) setCollapsed((c) => saveCollapsed(new Set([...c].filter((n) => !added.includes(n)))));
  }, [groups]); // eslint-disable-line react-hooks/exhaustive-deps
  // A product row's own menu calls preventDefault, so this only answers right-clicks elsewhere in the sidebar.
  function sidebarMenu(event: React.MouseEvent) {
    if (event.defaultPrevented) return;
    const names = groups.map((g) => g.name);
    onSidebarMenu(event, { count: names.length, collapsed: names.filter((n) => collapsed.has(n)).length,
      setAll: (open) => setCollapsed(saveCollapsed(open ? new Set() : new Set(names))) });
  }
  function groupMenu(event: React.MouseEvent, name: string, ids: string[], index: number) {
    event.preventDefault();
    onGroupMenu(event, { name, ids, collapsed: collapsed.has(name), index, total: groups.length, toggle: () => toggleGroup(name) });
  }

  // Dragging products between groups. Mouse events, not HTML5 drag and drop: Tauri's file-drop handler
  // (ZIP drops) keeps HTML5 drag and drop from working on Windows.
  const press = useRef<{ id: string; x: number; y: number }>(undefined);
  const [drag, setDrag] = useState<{ items: string[]; over?: string }>();
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const ghost = useRef<HTMLDivElement>(null);
  const justDragged = useRef(false);
  const [spring, setSpring] = useState<string>();
  const springTimer = useRef<number>(undefined);
  const groupOf = (id: string) => products.find((p) => p.id === id)?.group ?? null;
  const valid = (key: string | undefined, items: string[]) => {
    if (!key) return false;
    const t = dropTarget(key);
    if (t === "new") return true;
    if (typeof t !== "string" && "at" in t) {
      if (items.includes(t.at)) return false;
      const plan = placeAt(layout, items, t.at, t.side);
      return plan.changes.length > 0 || plan.productOrder!.join("\n") !== orderedIds(layout).join("\n");
    }
    const to = t === "none" ? null : t.group;
    return items.some((id) => groupOf(id) !== to);
  };
  const validRef = useRef(valid);
  validRef.current = valid;
  const onDropRef = useRef(onDrop);
  onDropRef.current = onDrop;
  const collapsedRef = useRef(collapsed);
  collapsedRef.current = collapsed;
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const p = press.current;
      if (p && !dragRef.current && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 4) {
        const items = multi.has(p.id) && multi.size > 1 ? [...multi] : [p.id];
        dragRef.current = { items };
        setDrag({ items });
      }
      const d = dragRef.current;
      if (!d) return;
      if (ghost.current) { ghost.current.style.left = `${e.clientX}px`; ghost.current.style.top = `${e.clientY}px`; }
      // Over a product row: before or after it, by which half the pointer is in (a blue line shows it).
      const hit = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const row = hit?.closest<HTMLElement>("li.prod[data-pid]");
      const box = row?.getBoundingClientRect();
      const over = row && box ? `at:${row.dataset.pid}:${e.clientY < box.top + box.height / 2 ? "before" : "after"}` : hit?.closest<HTMLElement>("[data-drop]")?.dataset.drop;
      if (over === d.over) return;
      window.clearTimeout(springTimer.current);
      const t = over ? dropTarget(over) : undefined;
      if (t && typeof t !== "string" && "group" in t && collapsedRef.current.has(t.group)) springTimer.current = window.setTimeout(() => setSpring(t.group), SPRING_MS);
      dragRef.current = { ...d, over };
      setDrag(dragRef.current);
    };
    const end = (drop: boolean) => {
      press.current = undefined;
      const d = dragRef.current;
      if (!d) return;
      dragRef.current = undefined;
      setDrag(undefined); setSpring(undefined); window.clearTimeout(springTimer.current);
      justDragged.current = true;
      window.setTimeout(() => { justDragged.current = false; });
      if (drop && d.over && validRef.current(d.over, d.items)) onDropRef.current(d.items, dropTarget(d.over));
    };
    const up = () => end(true);
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && dragRef.current) { e.preventDefault(); end(false); } };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("keydown", key); };
  }, [multi]);
  // ⌘F (Ctrl+F) filters the products, unless something else on screen takes it (an editor's search).
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.code !== "KeyF" || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      if ((e.target as HTMLElement | null)?.closest?.(".cm-editor")) return;
      e.preventDefault(); filterField.current?.focus(); filterField.current?.select();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  const nav = (key: Selection["kind"], label: string, Icon: typeof OverviewIcon) => (
    <li className={selection.kind === key ? "sel" : ""} title={tips[key]} onClick={() => onSelect({ kind: key } as Selection)}>
      <Icon />{label}{!!badges[key] && <span className="badge">{badges[key]}</span>}
    </li>
  );
  // ⌘-click adds to or removes from the multi-selection (Ctrl-click is a right-click on macOS).
  function clickProduct(event: React.MouseEvent, product: Product) {
    if (justDragged.current) return;
    const adding = event.metaKey || (info?.platform !== "macos" && event.ctrlKey);
    if (adding) {
      const next = new Set(multi.size ? multi : selection.kind === "product" ? [selection.id] : []);
      if (next.has(product.id)) next.delete(product.id); else next.add(product.id);
      onMultiChange(next);
      return;
    }
    if (multi.size) onMultiChange(new Set());
    onSelect({ kind: "product", id: product.id });
  }
  const over = drag && valid(drag.over, drag.items) ? drag.over : undefined;
  const isTarget = (p: Product) => selection.kind === "newRelease" && releaseTarget === p.id;
  const row = (p: Product, drop: string) => {
    const target = isTarget(p);
    const releasing = marks?.(p.id).releasing;
    const lifted = drag?.items.includes(p.id);
    const line = over === `at:${p.id}:before` ? "ins-before" : over === `at:${p.id}:after` ? "ins-after" : "";
    return (
      <li key={p.id} data-drop={drop} data-pid={p.id} className={`prod ${selection.kind === "product" && selection.id === p.id ? "sel" : ""} ${multi.has(p.id) ? "multi" : ""} ${menuTarget === p.id ? "ctx" : ""} ${releasing ? "releasing" : ""} ${target ? "target" : ""} ${lifted ? "lifted" : ""} ${line}`}
        title={releasing ? releasingText(releasing) : target ? "New Release is showing this product" : undefined}
        onPointerDown={(e) => { if (e.button === 0) press.current = { id: p.id, x: e.clientX, y: e.clientY }; }}
        onClick={(e) => clickProduct(e, p)} onContextMenu={(e) => onProductMenu(e, p)}>
        <ProductIcon id={p.id} type={p.type} />
        <div className="txt">
          <div className="n">{shortName(p.name)}</div>
          <div className="s">{releasing ? releasingText(releasing) : p.currentVersion ? `${p.currentVersion} · live` : "Not released yet"}</div>
        </div>
        {target && <ReleaseIcon className="target-glyph" />}
        <Marks m={marks?.(p.id)} />
      </li>
    );
  };
  const dragGrouped = !!drag?.items.some((id) => groupOf(id));
  const shownLoose = loose.filter(matches);
  const shownCount = query ? products.filter(matches).length : products.length;
  const addShortcut = info?.platform === "macos" ? "⇧⌘N" : "Ctrl+Shift+N";
  const dragged = drag ? products.find((p) => p.id === drag.items[0]) : undefined;
  /** Where the drop goes; a move within the same group says nothing (the blue line shows it). */
  function ghostLabel(key: string) {
    const t = dropTarget(key);
    if (t === "new") return "→ new group";
    if (t === "none") return "→ no group";
    if ("group" in t) return `→ ${t.group}`;
    const to = groupOf(t.at);
    return drag?.items.some((id) => groupOf(id) !== to) ? `→ ${to ?? "no group"}` : "";
  }
  return (
    <aside className={`sidebar ${drag ? "dragging" : ""}`} onContextMenu={sidebarMenu} onDragStart={(e) => e.preventDefault()}>
      <div className="traffic" data-tauri-drag-region />
      <div className="side-scroll">
        <ul className="nav">
          {nav("overview", "Overview", OverviewIcon)}
          {nav("newRelease", "New Release", ReleaseIcon)}
          {nav("history", "History", HistoryIcon)}
        </ul>
        <div className="side-head">Products <span>{multi.size > 1 ? `${multi.size} selected` : query ? `${shownCount} of ${products.length}` : products.length}</span>
          <button className="icon-btn add" title={`Add Product… ${addShortcut}`} onClick={onAddProduct}><PlusIcon /></button>
        </div>
        <div className={`side-filter ${filter ? "has" : ""}`}>
          <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5 14 14" /></svg>
          <input ref={filterField} value={filter} placeholder={`Filter products  ${info?.platform === "macos" ? "⌘F" : "Ctrl+F"}`} aria-label="Filter products"
            onChange={(e) => setFilter(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") { setFilter(""); e.currentTarget.blur(); } }} />
          {filter && <button className="clear" title="Clear" aria-label="Clear the filter" onClick={() => setFilter("")}>✕</button>}
        </div>
        <ul className="nav">
          {shownLoose.length > 0 && <li className={`grp ${over === "none" ? "over" : ""}`} data-drop="none"><ul>{shownLoose.map((p) => row(p, "none"))}</ul></li>}
          {groups.map(({ name, items }, index) => {
            const shown = items.filter(matches);
            if (query && !shown.length) return null;
            const key = `group:${name}`;
            const open = !!query || !collapsed.has(name) || spring === name;
            const summary = open ? undefined : groupMarks(items.map((p) => marks?.(p.id)));
            const hiddenTarget = !open && items.some(isTarget);
            return (
              <li key={name} className={`grp ${over === key ? "over" : ""}`} data-drop={key}>
                <ul>
                  <li className={`grp-head ${menuGroup === name ? "ctx" : ""}`} role="button" aria-expanded={open}
                    onClick={() => { if (!query && renaming !== name && !justDragged.current) toggleGroup(name); }} onContextMenu={(e) => groupMenu(e, name, items.map((p) => p.id), index)}>
                    <span className={`tw ${open ? "open" : ""}`}><svg viewBox="0 0 10 10" width="9" height="9" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M3.5 2 6.5 5l-3 3" /></svg></span>
                    {renaming === name ? <GroupNameField name={name} onEnd={(to) => onRenameEnd(name, to)} />
                      : <span className="g" onDoubleClick={(e) => { e.stopPropagation(); onRenameStart(name); }}>{name}</span>}
                    {hiddenTarget && <ReleaseIcon className="target-glyph" />}
                    {summary && <Marks m={summary} />}
                    <span className="n">{items.length}</span>
                  </li>
                  {open && shown.map((p) => row(p, key))}
                  {open && !items.length && <li className="grp-empty">Empty · drag products here</li>}
                </ul>
              </li>
            );
          })}
          {drag && dragGrouped && <li className={`drop-zone ${over === "none" ? "over" : ""}`} data-drop="none">Drop here to take {drag.items.length > 1 ? "them out of their groups" : "it out of its group"}</li>}
          {drag && <li className={`drop-zone ${over === "new" ? "over" : ""}`} data-drop="new"><PlusIcon />Drop here for a new group</li>}
          <li className="add-row" onClick={onAddProduct}>
            <span className="plus"><PlusIcon /></span>Add Product…<span className="key">{addShortcut}</span>
          </li>
        </ul>
      </div>
      {drag && dragged && (
        <div className="drag-ghost" ref={ghost} style={{ left: -999, top: -999 }}>
          <ProductIcon id={dragged.id} type={dragged.type} />
          <span>{shortName(dragged.name)}{drag.items.length > 1 ? ` and ${drag.items.length - 1} more` : ""}</span>
          {over && <span className="to">{ghostLabel(over)}</span>}
          {drag.items.length > 1 && <span className="count">{drag.items.length}</span>}
        </div>
      )}
      <div className="side-foot">
        <div className="svn" title={svn?.problem}>
          <i style={{ background: svn?.problem ? "var(--orange)" : "var(--green)" }} />
          {svn === undefined ? "Checking svn…" : svn.version ? `svn ${svn.version}` : "svn unavailable"}
        </div>
        <div className="foot-row">
          <div className="ident">
            <img src={appIcon} alt="" />
            <div><div className="t">ReleaseDock</div><div className="v">Version {info?.version ?? ""}</div></div>
          </div>
          <button className="icon-btn" title="Settings…" onClick={() => settingsApi.open()}><GearIcon /></button>
        </div>
      </div>
    </aside>
  );
}

/** "Radius Booking - AI-Powered …" → "Radius Booking", as the preview shows. */
export function shortName(name: string): string {
  return name.split(/\s[–-]\s/)[0];
}

type RowMarks = { local: number; unread: number; behind: boolean; incoming?: number; loginFailed?: boolean; problem?: string; checking?: boolean; releasing?: { version?: string; state: string } };

/** The row's second line while a release is under way (design-preview/release-identity.html). */
function releasingText(r: { version?: string; state: string }) {
  const v = r.version ? ` ${r.version}` : "";
  if (r.state === "previewed") return `Release${v} · review`;
  if (r.state === "recoveryRequired") return `Release${v} needs recovery`;
  return `Releasing${v}`;
}

/** A closed group's heading sums up its products' marks, so closing it hides nothing important. */
function groupMarks(all: (RowMarks | undefined)[]): RowMarks {
  const m = all.filter((x): x is RowMarks => !!x);
  const releasing = m.find((x) => x.releasing && x.releasing.state !== "previewed" && x.releasing.state !== "recoveryRequired")?.releasing;
  return {
    local: m.reduce((n, x) => n + x.local, 0), unread: m.reduce((n, x) => n + x.unread, 0), behind: m.some((x) => x.behind),
    incoming: m.reduce((n, x) => n + (x.incoming ?? 0), 0), loginFailed: m.some((x) => x.loginFailed), problem: m.find((x) => x.problem)?.problem,
    checking: m.some((x) => x.checking), releasing,
  };
}

/** Renames a group in place: Return saves, Escape cancels; the app's name rules show as you type. */
function GroupNameField({ name, onEnd }: { name: string; onEnd: (to?: string) => void }) {
  const [value, setValue] = useState(name);
  const done = useRef(false);
  const problem = groupProblem(value);
  const finish = (to?: string) => { if (done.current) return; done.current = true; onEnd(to); };
  return (
    <>
      <input className="g-edit" autoFocus value={value} maxLength={60} aria-label="Group name" aria-invalid={!!problem}
        onFocus={(e) => e.currentTarget.select()} onChange={(e) => setValue(e.target.value)} onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter" && !problem) finish(value.trim());
          if (e.key === "Escape") finish();
        }}
        onBlur={() => finish(problem ? undefined : value.trim())} />
      {problem && <span className="g-err" title={problem}>{problem}</span>}
    </>
  );
}

function Marks({ m }: { m?: RowMarks }) {
  if (m?.releasing && m.releasing.state !== "previewed" && m.releasing.state !== "recoveryRequired") return <span className="marks"><span className="spinner" title={releasingText(m.releasing)} /></span>;
  if (m?.checking) return <span className="marks"><span className="spinner" title="Checking WordPress.org…" aria-label="Checking WordPress.org" /></span>;
  if (!m || (!m.local && !m.unread && !m.behind && !m.problem && !m.loginFailed)) return null;
  return (
    <span className="marks">
      {m.loginFailed && <span className="mark red" title="WordPress.org refused the SVN login in the last commit. Edit the product to save the right password.">Login</span>}
      {m.problem && <span className="mark red" title={`Can't check WordPress.org: ${m.problem}`}>!</span>}
      {m.local > 0 && <span className="mark orange" title={`${m.local} local change(s) in the working copy`}>✎{m.local}</span>}
      {m.unread > 0 && <span className="mark blue" title={`${m.unread} commit${m.unread === 1 ? "" : "s"} made outside ReleaseDock. Open Activity to see ${m.unread === 1 ? "it" : "them"}.`}>●{m.unread}</span>}
      {m.behind && <span className="mark blue" title={m.incoming ? `Your working copy is behind WordPress.org by ${m.incoming} file${m.incoming === 1 ? "" : "s"}. Update to get ${m.incoming === 1 ? "it" : "them"}.` : "Your working copy is behind WordPress.org. Update to get the newer changes."}>↓{m.incoming || ""}</span>}
    </span>
  );
}
