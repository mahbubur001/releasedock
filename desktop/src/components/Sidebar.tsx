import { Fragment, useMemo, useState } from "react";
import { AppInfo, Product, ReleaseRow, settingsApi, SvnStatus } from "../api";
import { GearIcon, HistoryIcon, OverviewIcon, PlusIcon, ReleaseIcon } from "./Icons";
import { ProductIcon } from "./ProductIcon";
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
}

/** The sidebar's groups, for Expand All Groups and Collapse All Groups. */
export interface SidebarGroups { count: number; collapsed: number; setAll: (open: boolean) => void }

export function Sidebar({ products, selection, onSelect, svn, info, onAddProduct, releases, onProductMenu, menuTarget, multi, onMultiChange, marks, releaseTarget, onSidebarMenu }: Props) {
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
  // Groups (research feature #21): products without a group first, then each group by name; a group's
  // open or closed state is remembered on this computer.
  const grouped = useMemo(() => {
    const names = [...new Set(products.map((p) => p.group).filter((g): g is string => !!g))].sort((a, b) => a.localeCompare(b));
    return [{ name: undefined as string | undefined, items: products.filter((p) => !p.group) }, ...names.map((name) => ({ name, items: products.filter((p) => p.group === name) }))]
      .filter((g) => g.items.length > 0);
  }, [products]);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem("rd.sidebar.collapsedGroups") ?? "[]")); } catch { return new Set(); }
  });
  const saveCollapsed = (next: Set<string>) => { localStorage.setItem("rd.sidebar.collapsedGroups", JSON.stringify([...next])); return next; };
  const toggleGroup = (name: string) => setCollapsed((c) => {
    const next = new Set(c);
    if (next.has(name)) next.delete(name); else next.add(name);
    return saveCollapsed(next);
  });
  // A product row's own menu calls preventDefault, so this only answers right-clicks elsewhere in the sidebar.
  function sidebarMenu(event: React.MouseEvent) {
    if (event.defaultPrevented) return;
    const names = grouped.map((g) => g.name).filter((n): n is string => !!n);
    onSidebarMenu(event, { count: names.length, collapsed: names.filter((n) => collapsed.has(n)).length,
      setAll: (open) => setCollapsed(saveCollapsed(open ? new Set() : new Set(names))) });
  }
  const nav = (key: Selection["kind"], label: string, Icon: typeof OverviewIcon) => (
    <li className={selection.kind === key ? "sel" : ""} title={tips[key]} onClick={() => onSelect({ kind: key } as Selection)}>
      <Icon />{label}{!!badges[key] && <span className="badge">{badges[key]}</span>}
    </li>
  );
  // ⌘-click adds to or removes from the multi-selection (Ctrl-click is a right-click on macOS).
  function clickProduct(event: React.MouseEvent, product: Product) {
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
  const addShortcut = info?.platform === "macos" ? "⇧⌘N" : "Ctrl+Shift+N";
  return (
    <aside className="sidebar" onContextMenu={sidebarMenu}>
      <div className="traffic" data-tauri-drag-region />
      <div className="side-scroll">
        <ul className="nav">
          {nav("overview", "Overview", OverviewIcon)}
          {nav("newRelease", "New Release", ReleaseIcon)}
          {nav("history", "History", HistoryIcon)}
        </ul>
        <div className="side-head">Products <span>{multi.size > 1 ? `${multi.size} selected` : products.length}</span>
          <button className="icon-btn add" title={`Add Product… ${addShortcut}`} onClick={onAddProduct}><PlusIcon /></button>
        </div>
        <ul className="nav">
          {grouped.map(({ name, items }) => (
            <Fragment key={name ?? ""}>
              {name && (
                <li className="grp-head" role="button" aria-expanded={!collapsed.has(name)} onClick={() => toggleGroup(name)}>
                  <span className={`tw ${collapsed.has(name) ? "" : "open"}`}><svg viewBox="0 0 10 10" width="9" height="9" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M3.5 2 6.5 5l-3 3" /></svg></span>{name}<span className="n">{items.length}</span>
                </li>
              )}
              {!(name && collapsed.has(name)) && items.map((p) => {
                const target = selection.kind === "newRelease" && releaseTarget === p.id;
                const releasing = marks?.(p.id).releasing;
                return (
            <li key={p.id} className={`prod ${selection.kind === "product" && selection.id === p.id ? "sel" : ""} ${multi.has(p.id) ? "multi" : ""} ${menuTarget === p.id ? "ctx" : ""} ${releasing ? "releasing" : ""} ${target ? "target" : ""}`}
              title={releasing ? releasingText(releasing) : target ? "New Release is showing this product" : undefined} onClick={(e) => clickProduct(e, p)} onContextMenu={(e) => onProductMenu(e, p)}>
              <ProductIcon id={p.id} type={p.type} />
              <div className="txt">
                <div className="n">{shortName(p.name)}</div>
                <div className="s">{releasing ? releasingText(releasing) : p.currentVersion ? `${p.currentVersion} · live` : "Not released yet"}</div>
              </div>
              {target && <ReleaseIcon className="target-glyph" />}
              <Marks m={marks?.(p.id)} />
            </li>
                );
              })}
            </Fragment>
          ))}
          <li className="add-row" onClick={onAddProduct}>
            <span className="plus"><PlusIcon /></span>Add Product…<span className="key">{addShortcut}</span>
          </li>
        </ul>
      </div>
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
