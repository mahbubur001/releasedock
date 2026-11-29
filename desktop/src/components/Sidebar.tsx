import { Menu } from "@tauri-apps/api/menu";
import { AppInfo, Product, ReleaseRow, settingsApi, SvnStatus } from "../api";
import { GearIcon, HistoryIcon, OverviewIcon, PlusIcon, ReleaseIcon } from "./Icons";
import { ProductIcon } from "./ProductIcon";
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
  onEditProduct: (id: string) => void;
  onDeleteProduct: (product: Product) => void;
  /** Status at a glance (research P1 #1): local changes, unread commits, server ahead, server unreachable. */
  marks?: (productId: string) => { local: number; unread: number; behind: boolean; problem?: string };
}

export function Sidebar({ products, selection, onSelect, svn, info, onAddProduct, releases, onEditProduct, onDeleteProduct, marks }: Props) {
  // Swift `Sidebar.badge`: New Release counts releases awaiting approval, History counts recoveries.
  const badges: Partial<Record<Selection["kind"], number>> = {
    newRelease: releases.filter((r) => r.state === "previewed" || r.state === "approved").length,
    history: releases.filter((r) => r.state === "recoveryRequired").length,
  };
  const nav = (key: Selection["kind"], label: string, Icon: typeof OverviewIcon) => (
    <li className={selection.kind === key ? "sel" : ""} onClick={() => onSelect({ kind: key } as Selection)}>
      <Icon />{label}{!!badges[key] && <span className="badge">{badges[key]}</span>}
    </li>
  );
  // A native context menu, like Swift's product list.
  async function productMenu(event: React.MouseEvent, product: Product) {
    event.preventDefault();
    const menu = await Menu.new({ items: [
      { text: "Edit…", action: () => onEditProduct(product.id) },
      { item: "Separator" },
      { text: "Delete…", action: () => onDeleteProduct(product) },
    ] });
    await menu.popup();
  }
  return (
    <aside className="sidebar">
      <div className="traffic" data-tauri-drag-region />
      <div className="side-scroll">
        <ul className="nav">
          {nav("overview", "Overview", OverviewIcon)}
          {nav("newRelease", "New Release", ReleaseIcon)}
          {nav("history", "History", HistoryIcon)}
        </ul>
        <div className="side-head">Products <span>{products.length}</span></div>
        <ul className="nav">
          {products.map((p) => (
            <li key={p.id} className={`prod ${selection.kind === "product" && selection.id === p.id ? "sel" : ""}`} onClick={() => onSelect({ kind: "product", id: p.id })} onContextMenu={(e) => productMenu(e, p)}>
              <ProductIcon id={p.id} type={p.type} />
              <div className="txt">
                <div className="n">{shortName(p.name)}</div>
                <div className="s">{p.currentVersion ? `${p.currentVersion} · live` : "Not released yet"}</div>
              </div>
              <Marks m={marks?.(p.id)} />
            </li>
          ))}
        </ul>
      </div>
      <div className="side-foot">
        <div className="svn" title={svn?.problem}>
          <i style={{ background: svn?.problem ? "var(--orange)" : "var(--green)" }} />
          {svn === undefined ? "Checking svn…" : svn.version ? `svn ${svn.version}` : "svn unavailable"}
        </div>
        <div className="foot-row">
          <div className="ident">
            <div><div className="t">ReleaseDock</div><div className="v">Version {info?.version ?? ""}</div></div>
          </div>
          <button className="icon-btn" title="Add Product… ⇧⌘N" onClick={onAddProduct}><PlusIcon /></button>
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

function Marks({ m }: { m?: { local: number; unread: number; behind: boolean; problem?: string } }) {
  if (!m || (!m.local && !m.unread && !m.behind && !m.problem)) return null;
  return (
    <span className="marks">
      {m.problem && <span className="mark red" title={`Can't check WordPress.org: ${m.problem}`}>!</span>}
      {m.local > 0 && <span className="mark orange" title={`${m.local} local change(s) in the working copy`}>✎{m.local}</span>}
      {m.unread > 0 && <span className="mark blue" title={`${m.unread} new commit(s) made outside ReleaseDock. See Activity.`}>●{m.unread}</span>}
      {m.behind && <span className="mark blue" title="WordPress.org has newer changes. Update the working copy from the product page.">↓</span>}
    </span>
  );
}
