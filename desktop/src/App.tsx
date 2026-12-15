import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { ReleaseKind } from "./api";
import { api, AppInfo, settingsApi, bumpApi, directoryPage, errorText, Product, productMenuApi, productsApi, productTabs, ReleaseRow, restoreApi, ServerComparison, SvnStatus, UiTestRelease } from "./api";
import { DropTarget, GroupInfo, Sidebar, SidebarGroups, shortName } from "./components/Sidebar";
import { groupMenuItems, sidebarMenuItems } from "./components/sidebarMenu";
import { applyPlan, GroupPlan, GroupState, isSortedByName, moveGroup, moveTo, newGroup, placeAt, rename, sidebarGroups, sortByName, undoPlan, ungroup } from "./components/groupOps";
import { Toolbar } from "./components/Toolbar";
import { MoreIcon, RefreshIcon, TerminalIcon, UpdateIcon } from "./components/Icons";
import { bulkMenuItems, ProductAction, ProductMenuState, productMenuItems, rememberVersions } from "./components/productMenu";
import { CommandPalette, flattenMenu, PaletteItem } from "./components/CommandPalette";
import { ContextMenu, ContextMenuRequest } from "./components/ContextMenu";
import { ChooseVersionSheet, downloadVersion, Notice, NoticeBar } from "./screens/ProductActions";
import { CompareSheet } from "./screens/CompareSheet";
import { requestWorkingCopyAction, trashName, WorkingCopyAction } from "./screens/workingCopyRequests";
import { AddProductSheet } from "./screens/AddProduct";
import { dropsClaimed, overSidebar } from "./components/dropGuard";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { Overview } from "./screens/Overview";
import { ProductTabs, useProductTab } from "./screens/ProductView";
import { OverviewAction, ProductOverview } from "./screens/product/Overview";
import { ActivityTabV3 } from "./screens/product/Activity";
import { ReleasesTabV3 } from "./screens/product/Releases";
import { FilesTabV3 } from "./screens/product/Files";
import { History } from "./screens/History";
import { TranscriptDrawer } from "./components/Transcript";
import { NewRelease } from "./screens/NewRelease";
import { ProductSheet, SheetRequest } from "./screens/ProductSheet";
import { BumpSheet, RestoreRequest, RestoreSheet } from "./screens/RestoreBump";
import { UpdateToolbarButton, useUpdateStatus } from "./updates/UpdateWindow";
import { ago } from "./screens/format";

/** Release states after which nothing more happens (History and New Release use the same list). */
const TERMINAL = ["completed", "failed", "cancelled"];
const IS_MAC_APP = /Mac/.test(navigator.platform || navigator.userAgent);

export type Selection =
  | { kind: "overview" }
  | { kind: "newRelease"; productId?: string; releaseKind?: ReleaseKind }
  | { kind: "history" }
  | { kind: "product"; id: string };

export default function App() {
  const [info, setInfo] = useState<AppInfo>();
  const [svn, setSvn] = useState<SvnStatus>();
  const [products, setProducts] = useState<Product[]>([]);
  const firstProduct = useRef<string | undefined>(undefined);
  firstProduct.current = products[0]?.id;
  const [releases, setReleases] = useState<ReleaseRow[]>([]);
  const [error, setError] = useState<string>();
  const [refreshedAt, setRefreshedAt] = useState<number>();
  const [selection, setSelection] = useState<Selection>({ kind: "overview" });
  const [tab, setTab] = useProductTab();
  const [, tick] = useState(0);
  const [autoRun, setAutoRun] = useState<UiTestRelease>();
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [sheet, setSheet] = useState<SheetRequest>();
  const updateStatus = useUpdateStatus();
  const [restoreFor, setRestoreFor] = useState<Product>();
  const [restoreAuto, setRestoreAuto] = useState(false);
  const [testHooks, setTestHooks] = useState<{ restore?: { productId: string; auto: boolean } | null; bump?: { productId: string; folder: string } | null }>({});
  const [restoreRun, setRestoreRun] = useState<RestoreRequest>();
  const [bump, setBump] = useState<{ product: Product; folder: string; onApplied?: () => void }>();
  /** A release to continue in New Release (Swift `AppModel.open(release)`). */
  const [resumeId, setResumeId] = useState<string>();
  const [confirmDelete, setConfirmDelete] = useState<Product>();
  /** A release to select when History opens (Swift `historySelection`). */
  const [historyFocus, setHistoryFocus] = useState<string>();
  /** Swift `pendingSource`: a package handed to New Release from Overview (or a drop). */
  const [pendingSource, setPendingSource] = useState<string>();
  /** Bumped by every New Release button, shortcut and menu item: a finished release on screen is cleared (Swift's buttons call `wizard.reset()`). */
  const [freshRelease, setFreshRelease] = useState(0);
  const newRelease = useCallback((productId?: string, releaseKind?: ReleaseKind) => {
    setSelection({ kind: "newRelease", productId, releaseKind });
    setFreshRelease((n) => n + 1);
  }, []);
  const startRelease = useCallback((path?: string, productId?: string) => {
    // A package clears a finished release itself (NewRelease's pendingSource); a button starts a new one.
    if (!path) return newRelease(productId);
    setPendingSource(path);
    setSelection({ kind: "newRelease", productId });
  }, [newRelease]);
  const [deleteError, setDeleteError] = useState<string>();
  const [deleting, setDeleting] = useState(false);
  const [trashWorkingCopy, setTrashWorkingCopy] = useState(false);
  /** Products picked with ⌘-click for bulk actions. */
  const [multi, setMulti] = useState<Set<string>>(new Set());
  /** What the last product menu action did (screens/ProductActions.tsx). */
  const [notice, setNotice] = useState<Notice>();
  const closeNotice = useCallback(() => setNotice(undefined), []);
  const [chooseVersionFor, setChooseVersionFor] = useState<Product>();
  /** Add Product v2 (screens/AddProduct.tsx); `path` opens it on Folder or ZIP. */
  const [addProduct, setAddProduct] = useState<{ path?: string }>();
  /** The open product menu, and the product it is for (outlined in the sidebar). */
  const [contextMenu, setContextMenu] = useState<ContextMenuRequest & { productId?: string; groupName?: string }>();
  const closeContextMenu = useCallback(() => setContextMenu(undefined), []);
  // The sidebar can be hidden (Swift's sidebar toggle); remembered between launches.
  const [sidebarHidden, setSidebarHidden] = useState(() => localStorage.getItem("rd.sidebar.hidden") === "1");
  const toggleSidebar = useCallback(() => setSidebarHidden((h) => {
    try { localStorage.setItem("rd.sidebar.hidden", h ? "0" : "1"); } catch { /* not remembered */ }
    return !h;
  }), []);
  const toggleSidebarRef = useRef(toggleSidebar);
  const [paletteOpen, setPaletteOpen] = useState(false);
  toggleSidebarRef.current = toggleSidebar;
  const openRelease = useCallback((id: string) => { setResumeId(id); setSelection({ kind: "newRelease" }); }, []);

  // How each working copy compares with WordPress.org: one read-only `svn info` per product, on launch and on request.
  const [server, setServer] = useState<Record<string, ServerComparison & { checkedAt: number }>>({});
  /** Products with a check against WordPress.org running: the sidebar row and Check Now show it. */
  const [checking, setChecking] = useState<Record<string, number>>({});
  const track = useCallback(<T,>(id: string, work: Promise<T>) => {
    setChecking((old) => ({ ...old, [id]: (old[id] ?? 0) + 1 }));
    return work.finally(() => setChecking((old) => ({ ...old, [id]: Math.max(0, (old[id] ?? 1) - 1) })));
  }, []);
  const setChecked = useCallback((id: string, c: ServerComparison) => setServer((old) => ({ ...old, [id]: { ...c, checkedAt: Date.now() } })), []);
  // `shown`: a check you asked for shows a spinner on the product's row; background checks (launch, every 30
  // minutes, after a release step) stay quiet.
  const checkServer = useCallback((id: string, shown = false) => {
    const work = productTabs.compareWithServer(id).then((c) => setChecked(id, c), (e) => setChecked(id, { behind: false, problem: errorText(e) }));
    // A release made on another computer: the saved version follows WordPress.org.
    productTabs.syncReleasedVersion(id).then((v) => { if (v) api.products().then(setProducts, () => {}); }, () => {});
    return shown ? track(id, work) : work;
  }, [track, setChecked]);
  // Sidebar marks: local changes (local `svn status`) and unread commits (scoped `svn log`, which also notifies).
  const [localChanges, setLocalChanges] = useState<Record<string, number>>({});
  const [workingCopyExists, setWorkingCopyExists] = useState<Record<string, boolean>>({});
  const [unread, setUnread] = useState<Record<string, number>>({});
  const checkLocal = useCallback((id: string) => {
    productTabs.workingCopy(id).then((s) => {
      setLocalChanges((old) => ({ ...old, [id]: s.exists ? s.changes.length : 0 }));
      setWorkingCopyExists((old) => ({ ...old, [id]: s.exists }));
    }, () => {});
  }, []);
  const checkActivity = useCallback((id: string, shown = false) => {
    const work = productTabs.activityStatus(id).then((s) => setUnread((old) => ({ ...old, [id]: s.unread.length })), () => {});
    return shown ? track(id, work) : work;
  }, [track]);
  const checkProduct = useCallback((id: string, shown = false) => { checkServer(id, shown); checkLocal(id); checkActivity(id, shown); }, [checkServer, checkLocal, checkActivity]);
  const [reloading, setReloading] = useState(false);
  /** “Releasing Testimonial Slider 3.0.4”: the release on screen names itself in the window title. */
  const [releaseTitle, setReleaseTitle] = useState<string>();
  const [compareFor, setCompareFor] = useState<Product>();
  /** The sidebar's groups in order, empty ones included (design-preview/sidebar-groups.html). */
  const [groupOrder, setGroupOrder] = useState<string[]>([]);
  /** The products in the order they were dragged into (design-preview/sidebar-reorder.html). */
  const [productOrder, setProductOrder] = useState<string[]>([]);
  /** The group whose name is being edited; `before` is set for a group just made, so Undo removes it. */
  const [renaming, setRenaming] = useState<{ name: string; before?: GroupState }>();
  // For the ⌘R shortcut, which is registered once.
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const checkProductRef = useRef(checkProduct);
  checkProductRef.current = checkProduct;
  const productsRef = useRef(products);
  productsRef.current = products;
  const productIds = products.map((p) => p.id).join(",");
  useEffect(() => {
    const ids = productIds.split(",").filter(Boolean);
    ids.forEach((id) => checkProduct(id));
    // Preparing updates the working copy and publishing commits, so the marks change at these steps.
    const settled = ["previewed", "completed", "failed", "cancelled", "recoveryRequired"];
    const offPipeline = listen<{ state: string }>("pipeline-event", (e) => { if (settled.includes(e.payload.state)) ids.forEach((id) => checkProduct(id)); });
    // Every 30 minutes, like the research's polled activity feed; each check is one read-only svn call.
    const timer = setInterval(() => ids.forEach((id) => checkProduct(id)), 30 * 60_000);
    // The release list follows each step as it happens, so the sidebar row says publishing while it publishes.
    const offStates = listen<{ releaseId: string; state: string }>("pipeline-event", (e) =>
      setReleases((rows) => rows.map((r) => (r.id === e.payload.releaseId && r.state !== e.payload.state ? { ...r, state: e.payload.state } : r))));
    return () => { clearInterval(timer); offPipeline.then((f) => f()); offStates.then((f) => f()); };
  }, [productIds, checkProduct]);

  const reload = useCallback(async () => {
    setReloading(true);
    try {
      const [p, r, g] = await Promise.all([api.products(), api.releases(), productMenuApi.sidebarGroups().catch(() => undefined)]);
      setProducts(p);
      setReleases(r);
      if (g) { setGroupOrder(g.groups); setProductOrder(g.products); }
      setError(undefined);
      setRefreshedAt(Date.now());
    } catch (e) {
      setError(String(e));
    } finally {
      setReloading(false);
    }
  }, []);

  useEffect(() => {
    api.appInfo().then(setInfo);
    api.svnStatus().then(setSvn);
    reload();
    api.uiTestView().then((view) => {
      if (!view) return;
      setSelection({ kind: "product", id: view.productId });
      setTab(view.tab as "overview" | "activity" | "releases" | "files");
      setTranscriptOpen(view.transcript);
      if (view.action) requestWorkingCopyAction(view.productId, view.action as WorkingCopyAction);
    });
    api.uiTestRelease().then((test) => {
      if (!test) return;
      setAutoRun(test);
      setSelection({ kind: "newRelease", productId: test.productId });
    });
    restoreApi.uiTest().then((restore) => setTestHooks((h) => ({ ...h, restore })));
    bumpApi.uiTest().then((bump) => setTestHooks((h) => ({ ...h, bump })));
    productsApi.uiTestSheet().then((test) => {
      if (!test) return;
      if (test.screen === "edit" && test.argument) setSheet({ kind: "edit", productId: test.argument });
      else setSheet({ kind: "add", screen: test.screen as "chooser" | "checkout" | "existing" | "manual", path: test.argument ?? undefined });
    });
    const timer = setInterval(() => tick((n) => n + 1), 30_000);
    // Swift's menu shortcuts (Ctrl elsewhere): ⇧⌘N adds a product, ⌘N opens New Release,
    // ⌘1–⌘4 pick Overview, Products, New Release and History.
    const onKey = (e: KeyboardEvent) => {
      // ⌃⌘S (Ctrl+Alt+S elsewhere) shows or hides the sidebar, as in Finder and Mail.
      if (e.code === "KeyS" && !e.shiftKey && (IS_MAC_APP ? e.metaKey && e.ctrlKey && !e.altKey : e.ctrlKey && e.altKey && !e.metaKey)) {
        e.preventDefault(); toggleSidebarRef.current(); return;
      }
      const onProduct = () => { const s = selectionRef.current; return s.kind === "product" ? productsRef.current.find((x) => x.id === s.id) : undefined; };
      // ⌥⌘1–⌥⌘4 pick the product tabs; ⌥⌘0 shows or hides the transcript.
      if ((e.metaKey || e.ctrlKey) && e.altKey && !e.shiftKey && /^Digit[0-4]$/.test(e.code) && onProduct()) {
        e.preventDefault();
        const n = Number(e.code.slice(5));
        if (n === 0) setTranscriptOpen((o) => !o);
        else setTab((["overview", "activity", "releases", "files"] as const)[n - 1]);
        return;
      }
      // ⌘K: Find Action. ⌘D: Compare with Server for the product on screen.
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.code === "KeyK") { e.preventDefault(); setPaletteOpen((o) => !o); return; }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.code === "KeyD") {
        const p = onProduct();
        if (p) { e.preventDefault(); setCompareFor(p); }
        return;
      }
      // ⌥⌘U: Update the working copy of the product on screen (research shortcut list).
      if ((e.metaKey || e.ctrlKey) && e.altKey && !e.shiftKey && e.code === "KeyU") {
        e.preventDefault(); window.dispatchEvent(new Event("rd-update-working-copy")); return;
      }
      // ⌥⌘R shows the working copy of the product on screen in Finder (the product menu's shortcut).
      if ((e.metaKey || e.ctrlKey) && e.altKey && !e.shiftKey && e.code === "KeyR") {
        e.preventDefault();
        const s = selectionRef.current;
        const p = s.kind === "product" ? productsRef.current.find((x) => x.id === s.id) : undefined;
        if (p) api.reveal(p.workingCopyPath).catch((err) => setNotice({ text: errorText(err), error: true }));
        return;
      }
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      // ⌘R: refresh everything on screen, including the server checks.
      if (e.key.toLowerCase() === "r" && !e.shiftKey) {
        e.preventDefault(); reload(); window.dispatchEvent(new Event("rd-refresh"));
        if (selectionRef.current.kind === "product") checkProductRef.current(selectionRef.current.id);
        return;
      }
      const key = e.key.toLowerCase();
      if (key === "n" && e.shiftKey) { e.preventDefault(); setAddProduct((a) => a ?? {}); return; }
      if (e.shiftKey) return;
      // ⌘I edits the product on screen.
      if (key === "i") {
        const s = selectionRef.current;
        if (s.kind === "product") { e.preventDefault(); setSheet((old) => old ?? { kind: "edit", productId: s.id }); }
        return;
      }
      if (key === "n") { e.preventDefault(); setSelection((s) => ({ kind: "newRelease", productId: s.kind === "product" ? s.id : undefined })); setFreshRelease((n) => n + 1); }
      else if (key === "1") { e.preventDefault(); setSelection({ kind: "overview" }); }
      else if (key === "2") { e.preventDefault(); setSelection((s) => s.kind === "product" ? s : firstProduct.current ? { kind: "product", id: firstProduct.current } : s); }
      else if (key === "3") { e.preventDefault(); setSelection({ kind: "newRelease" }); setFreshRelease((n) => n + 1); }
      else if (key === "4") { e.preventDefault(); setSelection({ kind: "history" }); }
    };
    window.addEventListener("keydown", onKey);
    // Open With / a ZIP dropped on the Dock icon (Swift `onOpenURL`): taken once on launch, then live.
    const takeOpened = () => invoke<string[]>("opened_packages").then((paths) => { if (paths[0]) startRelease(paths[0]); }, () => {});
    takeOpened();
    const offOpened = listen<string[]>("opened-packages", () => takeOpened());
    // The WordPress.org directory check found a release that is now live (src-tauri/src/release.rs).
    const offLive = listen("releases-changed", () => reload());
    return () => { clearInterval(timer); window.removeEventListener("keydown", onKey); offLive.then((f) => f()); offOpened.then((f) => f()); };
  }, [reload, startRelease]);

  // A folder or ZIP dropped on the sidebar opens Add Product on Folder or ZIP.
  useEffect(() => {
    const off = getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type !== "drop" || dropsClaimed() || !overSidebar(event.payload.position)) return;
      const path = event.payload.paths[0];
      if (path) setAddProduct({ path });
    });
    return () => { off.then((f) => f()); };
  }, []);
  // First launch: with no products yet, Add Product opens by itself.
  const offeredAdd = useRef(false);
  useEffect(() => {
    if (offeredAdd.current || !refreshedAt || error) return;
    offeredAdd.current = true;
    if (products.length === 0) setAddProduct({});
  }, [refreshedAt, products.length, error]);

  // Debug launch hooks: open Restore or Bump once the products are loaded.
  useEffect(() => {
    const { restore, bump } = testHooks;
    const restoreProduct = restore && products.find((p) => p.id === restore.productId);
    if (restoreProduct) { setRestoreAuto(restore!.auto); setRestoreFor(restoreProduct); setTestHooks((h) => ({ ...h, restore: null })); }
    const bumpProduct = bump && products.find((p) => p.id === bump.productId);
    if (bumpProduct) { setBump({ product: bumpProduct, folder: bump!.folder }); setTestHooks((h) => ({ ...h, bump: null })); }
  }, [testHooks, products]);

  // The product menu (components/productMenu.ts) and what each item does.
  /** The product New Release is showing (the sidebar marks its row). */
  const [releaseTarget, setReleaseTarget] = useState<string>();
  function sidebarMenu(event: React.MouseEvent, groups: SidebarGroups) {
    event.preventDefault();
    const state = { platform: info?.platform, groups: groups.count, collapsed: groups.collapsed, products: products.length, sorted: isSortedByName(groupState(), productNameMap()),
      sidebarShortcut: IS_MAC_APP ? "⌃⌘S" : "Ctrl+Alt+S" };
    setContextMenu({ x: event.clientX, y: event.clientY, items: sidebarMenuItems(state, (action) => {
      switch (action) {
        case "addProduct": setAddProduct((a) => a ?? {}); break;
        case "newRelease": newRelease(product?.id); break;
        case "newGroup": newGroupWith([]); break;
        case "sortByName": applyGroups(sortByName(groupState(), productNameMap()), "Sorted the products by name."); break;
        case "expandGroups": groups.setAll(true); break;
        case "collapseGroups": groups.setAll(false); break;
        case "refreshAll": reload(); products.forEach((p) => checkProduct(p.id, true)); window.dispatchEvent(new Event("rd-refresh")); break;
        case "hideSidebar": toggleSidebar(); break;
      }
    }) });
  }
  const releaseActive = (id: string) => releases.some((r) => r.productId === id && !TERMINAL.includes(r.state));
  // Sidebar groups (components/groupOps.ts): each change shows at once, is saved in one go, and offers Undo.
  const groupState = (): GroupState => ({ products: products.map((p) => (p.group ? { id: p.id, group: p.group } : { id: p.id })), order: groupOrder, productOrder });
  const productNameMap = () => new Map(products.map((p) => [p.id, p.name]));
  const allGroups = sidebarGroups(groupState()).map((g) => g.name);
  async function applyGroups(plan: GroupPlan, text?: string, undoTo = groupState()) {
    const after = applyPlan(groupState(), plan);
    const next = new Map(after.products.map((p) => [p.id, p.group]));
    setProducts((ps) => ps.map((p) => (next.has(p.id) && next.get(p.id) !== p.group ? { ...p, group: next.get(p.id) } : p)));
    setGroupOrder(plan.order);
    if (plan.productOrder) setProductOrder(plan.productOrder);
    try {
      const layout = await productMenuApi.applyGroups(plan.changes, plan.order, plan.productOrder);
      setGroupOrder(layout.groups); setProductOrder(layout.products);
      if (text) setNotice({ text, undo: () => { applyGroups(undoPlan(undoTo, after)); } });
    } catch (e) { setNotice({ text: `Could not change the groups: ${errorText(e)}`, error: true }); }
    reload();
  }
  const productNames = (ids: string[]) => (ids.length === 1 ? shortName(products.find((p) => p.id === ids[0])?.name ?? "") : `${ids.length} products`);
  /** Moves products into a group (null: out of their group). */
  const moveToGroup = (ids: string[], group: string | null) => {
    setMulti(new Set());
    applyGroups(moveTo(groupState(), ids, group), group ? `Moved ${productNames(ids)} to ${group}.` : `Took ${productNames(ids)} out of ${ids.length === 1 ? "its group" : "their groups"}.`);
  };
  /** Makes a group at the end with these products, and puts its name in edit mode. */
  function newGroupWith(ids: string[]) {
    const before = groupState();
    const plan = newGroup(before, ids);
    setMulti(new Set());
    applyGroups(plan);
    setRenaming({ name: plan.name, before });
  }
  function renameEnd(from: string, to?: string) {
    const before = renaming?.name === from ? renaming.before : undefined;
    setRenaming(undefined);
    if (to && to !== from) {
      const plan = rename(groupState(), from, to);
      applyGroups(plan, plan.merged ? `Merged ${from} into ${to}.` : before ? `Made ${to}.` : `Renamed ${from} to ${to}.`, before);
    } else if (before) setNotice({ text: `Made ${from}.`, undo: () => { applyGroups(undoPlan(before, groupState())); } });
  }
  function dropOnGroup(ids: string[], target: DropTarget) {
    if (target === "new") newGroupWith(ids);
    else if (target === "none") moveToGroup(ids, null);
    else if ("group" in target) moveToGroup(ids, target.group);
    else {
      // Before or after a product: its group and that spot.
      const plan = placeAt(groupState(), ids, target.at, target.side);
      const to = products.find((p) => p.id === target.at)?.group;
      const other = shortName(products.find((p) => p.id === target.at)?.name ?? "");
      setMulti(new Set());
      applyGroups(plan, plan.changes.length ? (to ? `Moved ${productNames(ids)} to ${to}.` : `Took ${productNames(ids)} out of ${ids.length === 1 ? "its group" : "their groups"}.`)
        : `Moved ${productNames(ids)} ${target.side} ${other}.`);
    }
  }
  function groupMenu(event: React.MouseEvent, g: GroupInfo) {
    setContextMenu({ x: event.clientX, y: event.clientY, groupName: g.name, items: groupMenuItems({ count: g.ids.length, collapsed: g.collapsed, index: g.index, total: g.total }, (action) => {
      switch (action) {
        case "rename": setRenaming({ name: g.name }); break;
        case "toggle": g.toggle(); break;
        case "refresh": reload(); g.ids.forEach((id) => checkProduct(id, true)); window.dispatchEvent(new Event("rd-refresh")); break;
        case "update": updateAll(g.ids); break;
        case "up": case "down": applyGroups(moveGroup(groupState(), g.name, action === "up" ? -1 : 1), `Moved ${g.name} ${action}.`); break;
        case "ungroup":
          applyGroups(ungroup(groupState(), g.name), g.ids.length ? `Ungrouped ${g.name}: ${g.ids.length === 1 ? "its product is" : `its ${g.ids.length} products are`} now without a group.` : `Removed ${g.name}.`);
          break;
      }
    }) });
  }
  const menuState = (p: Product): ProductMenuState => ({
    workingCopyExists: workingCopyExists[p.id], localChanges: localChanges[p.id], unread: unread[p.id] ?? 0,
    behind: !!server[p.id]?.behind, releaseActive: releaseActive(p.id), platform: info?.platform, groups: allGroups,
  });
  const failed = (what: string) => (e: unknown) => setNotice({ text: `${what}: ${errorText(e)}`, error: true });
  function runAction(p: Product, action: ProductAction) {
    switch (action.kind) {
      case "refresh": reload(); checkProduct(p.id, true); window.dispatchEvent(new Event("rd-refresh")); break;
      case "newRelease": newRelease(p.id); break;
      case "readmeUpdate": newRelease(p.id, "readmeUpdate"); break;
      case "restore": setRestoreFor(p); break;
      case "compare": setCompareFor(p); checkLocal(p.id); break;
      // The Files tab runs working-copy actions, with the same confirmations as its buttons.
      case "workingCopy": setSelection({ kind: "product", id: p.id }); setTab("files"); setHistoryFocus(undefined); requestWorkingCopyAction(p.id, action.action); break;
      case "reveal": api.reveal(p.workingCopyPath).catch(failed("Could not show the working copy")); break;
      case "terminal": productMenuApi.openInTerminal(p.workingCopyPath).catch(failed("Could not open a terminal")); break;
      case "openPage": { const page = directoryPage(p.svnRepositoryURL); if (page) openUrl(page).catch(failed("Could not open the page")); break; }
      case "copy": writeText(action.text).then(() => setNotice({ text: `Copied the ${action.what === "SVN URL" ? action.what : action.what.toLowerCase()} of ${shortName(p.name)}.` }), failed("Could not copy")); break;
      case "markRead":
        track(p.id, productTabs.activityStatus(p.id)
          .then((s) => s.unread.length ? productTabs.markActivityRead(p.id, Math.max(...s.unread)) : undefined)
          .then(() => { window.dispatchEvent(new CustomEvent("rd-activity-read", { detail: p.id })); return checkActivity(p.id); }, failed("Could not mark the activity as read")));
        break;
      case "edit": setSheet({ kind: "edit", productId: p.id }); break;
      case "remove": setTrashWorkingCopy(false); setConfirmDelete(p); break;
      case "download": downloadVersion(p, action.version, setNotice); break;
      case "chooseVersion": setChooseVersionFor(p); break;
      case "group": moveToGroup([p.id], action.group); break;
      case "newGroup": newGroupWith([p.id]); break;
    }
  }
  function overviewAction(p: Product, action: OverviewAction) {
    switch (action) {
      case "update": case "checkOut": runAction(p, { kind: "workingCopy", action: "update" }); break;
      case "newRelease": newRelease(p.id); break;
      case "readmeUpdate": newRelease(p.id, "readmeUpdate"); break;
      case "files": case "activity": case "releases": setTab(action); break;
      case "edit": setSheet({ kind: "edit", productId: p.id }); break;
      case "remove": setTrashWorkingCopy(false); setConfirmDelete(p); break;
      case "restore": setRestoreFor(p); break;
    }
  }
  // Update every selected working copy, one after another; products with a release under way are skipped.
  async function updateAll(ids: string[]) {
    const picked = products.filter((p) => ids.includes(p.id));
    const problems: string[] = [];
    let updated = 0;
    for (const [i, p] of picked.entries()) {
      const name = shortName(p.name);
      if (releaseActive(p.id)) { problems.push(`${name}: a release is in progress`); continue; }
      setNotice({ text: `Updating ${i + 1} of ${picked.length}: ${name}…`, busy: true });
      try {
        const state = await productTabs.update(p.id);
        if (state.changes.some((c) => c.isConflict || c.isTreeConflict)) problems.push(`${name}: has conflicts to resolve`);
        else updated += 1;
      } catch (e) { problems.push(`${name}: ${errorText(e)}`); }
      checkProduct(p.id);
    }
    reload();
    const done = `Updated ${updated} of ${picked.length} working copies.`;
    setNotice(problems.length ? { text: `${done} ${problems.join("; ")}.`, error: true } : { text: done });
  }
  function productMenu(event: React.MouseEvent, p: Product) {
    event.preventDefault();
    if (multi.size > 1 && multi.has(p.id)) {
      const ids = [...multi];
      setContextMenu({ x: event.clientX, y: event.clientY, items: bulkMenuItems(ids.length, (action) => {
        if (action === "refreshAll") { reload(); ids.forEach((id) => checkProduct(id, true)); }
        else if (action === "updateAll") updateAll(ids);
        else setMulti(new Set());
      }, allGroups, (group) => (group === undefined ? newGroupWith(ids) : moveToGroup(ids, group))) });
      return;
    }
    openProductMenu(p, event.clientX, event.clientY);
  }
  function openProductMenu(p: Product, x: number, y: number) {
    rememberVersions(p.id);
    setContextMenu({ x, y, productId: p.id, items: productMenuItems(p, menuState(p), (action) => runAction(p, action)) });
  }

  const product = selection.kind === "product" ? products.find((p) => p.id === selection.id) : undefined;
  // The Files tab's ↑ local and ↓ incoming counts. Incoming needs `svn status --show-updates`, so the server is
  // only asked when the background check already says this working copy is behind, once per server revision.
  // The sidebar's and Files tab's ↓ counts likewise, for every product that is behind.
  const [incomingCounts, setIncomingCounts] = useState<Record<string, { key: string; count: number }>>({});
  const asking = useRef(new Set<string>());
  const behindKeyOf = (id: string) => (server[id]?.behind ? `${server[id].localRevision}:${server[id].serverRevision}` : undefined);
  const incomingOf = (id: string) => { const key = behindKeyOf(id); return key && incomingCounts[id]?.key === key ? incomingCounts[id].count : 0; };
  useEffect(() => {
    for (const p of products) {
      const key = behindKeyOf(p.id);
      if (!key || incomingCounts[p.id]?.key === key || asking.current.has(`${p.id}:${key}`)) continue;
      asking.current.add(`${p.id}:${key}`);
      productTabs.incoming(p.id).then((changes) => setIncomingCounts((old) => ({ ...old, [p.id]: { key, count: changes.length } })), () => {});
    }
  }, [products, server]); // eslint-disable-line react-hooks/exhaustive-deps
  const filesCounts = product ? { out: releaseActive(product.id) ? 0 : localChanges[product.id] ?? 0, in: incomingOf(product.id) } : undefined;
  // Products whose SVN login WordPress.org refused in a commit (loginEvents).
  const [loginFailed, setLoginFailed] = useState<Record<string, boolean>>({});
  useEffect(() => {
    const on = (e: Event) => { const { productId, failed } = (e as CustomEvent<{ productId: string; failed: boolean }>).detail; setLoginFailed((old) => ({ ...old, [productId]: failed })); };
    window.addEventListener("rd-login", on);
    return () => window.removeEventListener("rd-login", on);
  }, []);
  // On a product (or a release of one), the line says how fresh the WordPress.org check is, and asks for a
  // refresh when it's old or failed (research feature #2): decisions made on stale SVN state are risky.
  const freshFor = product?.id ?? (selection.kind === "newRelease" ? selection.productId : undefined);
  const check = freshFor ? server[freshFor] : undefined;
  const STALE_MS = 35 * 60_000;
  const stale = !!check && !(checking[freshFor!] > 0) && (!!check.problem || Date.now() - check.checkedAt > STALE_MS);
  const fresh = checking[freshFor ?? ""] > 0 ? "Checking WordPress.org…"
    : stale ? (check!.problem ? "Can't check WordPress.org · Refresh to try again" : `Refresh required · checked ${ago(check!.checkedAt)}`)
    : check ? `Checked WordPress.org ${ago(check.checkedAt)}`
    : refreshedAt ? `Refreshed ${ago(refreshedAt)}` : "Loading…";
  const title = product ? shortName(product.name) : selection.kind === "history" ? "History" : selection.kind === "newRelease" ? releaseTitle ?? "New Release" : "Overview";

  const mod = IS_MAC_APP ? "⌘" : "Ctrl+", opt = IS_MAC_APP ? "⌥⌘" : "Ctrl+Alt+";
  const paletteItems = (): PaletteItem[] => {
    const go = (id: string, text: string, run: () => void, shortcut?: string): PaletteItem => ({ id, text, group: "Go to", shortcut, run });
    const items: PaletteItem[] = [
      go("overview", "Overview", () => setSelection({ kind: "overview" }), `${mod}1`),
      go("new", "New Release", () => newRelease(product?.id), `${mod}N`),
      go("history", "History", () => setSelection({ kind: "history" }), `${mod}4`),
      ...products.map((p) => go(`p:${p.id}`, p.name, () => { setSelection({ kind: "product", id: p.id }); setTab("overview"); })),
      { id: "add", text: "Add Product", group: "App", shortcut: IS_MAC_APP ? "⇧⌘N" : "Ctrl+Shift+N", run: () => setAddProduct((a) => a ?? {}) },
      { id: "refresh", text: "Refresh", group: "App", shortcut: `${mod}R`, run: () => { reload(); if (freshFor) checkProduct(freshFor, true); } },
      { id: "sidebar", text: sidebarHidden ? "Show Sidebar" : "Hide Sidebar", group: "View", shortcut: IS_MAC_APP ? "⌃⌘S" : "Ctrl+Alt+S", run: toggleSidebar },
      { id: "settings", text: "Settings", group: "App", run: () => { settingsApi.open().catch(() => {}); } },
    ];
    if (product) {
      const name = shortName(product.name);
      (["overview", "activity", "releases", "files"] as const).forEach((t, i) =>
        items.push({ id: `tab:${t}`, text: `Show ${t[0].toUpperCase()}${t.slice(1)}`, group: name, shortcut: `${opt}${i + 1}`, run: () => setTab(t) }));
      items.push({ id: "transcript", text: transcriptOpen ? "Hide Transcript" : "Show Transcript", group: name, shortcut: `${opt}0`, run: () => setTranscriptOpen((o) => !o) });
      items.push(...flattenMenu(productMenuItems(product, menuState(product), (action) => runAction(product, action)), name)
        .map((i) => (i.text.startsWith("Compare with Server") ? { ...i, shortcut: i.shortcut ?? `${mod}D` } : i)));
    }
    // The product menu repeats some app commands (Refresh, New Release): list each once.
    return items.filter((i, n) => items.findIndex((x) => x.text === i.text && (x.group === "App" || x.group === "Go to" || x.group === i.group)) === n);
  };

  return (
    <div className={`window platform-${info?.platform ?? "unknown"}${sidebarHidden ? " no-sidebar" : ""}`}>
      {!sidebarHidden && <Sidebar products={products} selection={selection} onSelect={(s) => { if (s.kind === "newRelease") newRelease(); else setSelection(s); setTab("overview"); setHistoryFocus(undefined); }} svn={svn} info={info} onAddProduct={() => setAddProduct({})}
        releases={releases} onProductMenu={productMenu} menuTarget={contextMenu?.productId} multi={multi} onMultiChange={setMulti}
        releaseTarget={releaseTarget} onSidebarMenu={sidebarMenu}
        groupOrder={groupOrder} productOrder={productOrder} onGroupMenu={groupMenu} menuGroup={contextMenu?.groupName} onDrop={dropOnGroup}
        renaming={renaming?.name} onRenameStart={(name) => setRenaming({ name })} onRenameEnd={renameEnd}
        marks={(id) => {
          // A release under way names itself on the row; its staged files aren't shown as local changes.
          const active = releases.find((r) => r.productId === id && !TERMINAL.includes(r.state));
          return { local: active ? 0 : localChanges[id] ?? 0, unread: unread[id] ?? 0, behind: !!server[id]?.behind, incoming: incomingOf(id), loginFailed: !!loginFailed[id], problem: server[id]?.problem, checking: (checking[id] ?? 0) > 0,
            releasing: active ? { version: active.version, state: active.state } : undefined };
        }} />}
      <section className="main">
        <Toolbar title={title} subtitle={fresh} stale={stale} sidebar={{ hidden: sidebarHidden, toggle: toggleSidebar, shortcut: IS_MAC_APP ? "⌃⌘S" : "Ctrl+Alt+S" }}>
          {product && <ProductTabs tab={tab} onChange={setTab} filesCounts={filesCounts} unread={unread[product.id] ?? 0} />}
          <span className="spacer" data-tauri-drag-region />
          <UpdateToolbarButton status={updateStatus} />
          <div className="tb-group">
            <button className={`tb-btn ${reloading || (freshFor && checking[freshFor]) ? "spinning" : ""}`} title="Refresh" onClick={() => { reload(); if (freshFor) checkProduct(freshFor, true); }}><RefreshIcon /></button>
            {product && <button className="tb-btn" title="Working copy" onClick={() => setTab("files")}><UpdateIcon />Files</button>}
            {product && <button className={`tb-btn ${transcriptOpen ? "on" : ""}`} title="Transcript" onClick={() => setTranscriptOpen((o) => !o)}><TerminalIcon /></button>}
            {product && <button className="tb-btn" title="Product actions" onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              openProductMenu(product, r.left, r.bottom + 4);
            }}><MoreIcon /></button>}
          </div>
          <button className="btn blue" title="New Release (⌘N)" disabled={products.length === 0} onClick={() => newRelease(product?.id)}>New Release…</button>
        </Toolbar>
        <div className="content">
          {error && <div className="pad"><div className="card"><b>Couldn't read ReleaseDock's data.</b><p className="muted selectable">{error}</p>
            <div className="actions" style={{ marginTop: 10 }}><button className="btn" onClick={() => api.quit()}>Quit</button></div></div></div>}
          {!error && selection.kind === "overview" && <Overview products={products} releases={releases} onOpenProduct={(id) => setSelection({ kind: "product", id })} onOpenRelease={openRelease} svn={svn} onCheckSvn={() => api.svnStatus().then(setSvn)}
            onStartRelease={startRelease} onAddProduct={() => setAddProduct({})} />}
          {!error && selection.kind === "history" && <History releases={releases} products={products} onChanged={reload} onOpenRelease={openRelease} focus={historyFocus} />}
          {/* Always mounted: a prepared release survives switching sections (Swift keeps it in AppModel). */}
          {!error && products.length === 0 && selection.kind === "newRelease" && (
            <div className="pad"><div className="card empty-card">
              <b>No products</b><span className="muted">Add a plugin or theme before releasing.</span>
              <button className="btn blue" onClick={() => setAddProduct({})}>Add Product…</button>
            </div></div>
          )}
          {!error && products.length > 0 && (
            <NewRelease visible={selection.kind === "newRelease"} releaseRows={releases} onTitle={setReleaseTitle} onProduct={setReleaseTarget}
              products={products} requestedProductId={selection.kind === "newRelease" ? selection.productId : undefined}
              requestedKind={selection.kind === "newRelease" ? selection.releaseKind : undefined} freshToken={freshRelease}
              resumeId={resumeId} onResumeTaken={() => setResumeId(undefined)}
              pendingSource={pendingSource} onPendingTaken={() => setPendingSource(undefined)}
              svnInstalled={!!svn?.version} onChanged={reload} onViewHistory={() => setSelection({ kind: "history" })}
              autoRun={autoRun} restore={restoreRun} onRestoreTaken={() => setRestoreRun(undefined)}
              onBump={(p, folder, onApplied) => setBump({ product: p, folder, onApplied })} />
          )}
          {!error && product && tab === "overview" && <ProductOverview key={product.id} product={product} releases={releases.filter((r) => r.productId === product.id)}
            status={{ localChanges: localChanges[product.id] ?? 0, unread: unread[product.id] ?? 0, workingCopyExists: workingCopyExists[product.id], server: server[product.id] }}
            checking={(checking[product.id] ?? 0) > 0}
            onCheckServer={() => { checkServer(product.id, true); checkLocal(product.id); }}
            onAction={(action) => overviewAction(product, action)} onOpenRelease={openRelease} onBump={(folder) => setBump({ product, folder })} />}
          {!error && product && tab === "activity" && <ActivityTabV3 key={product.id} product={product} server={server[product.id]} onRead={() => checkActivity(product.id)} onNewRelease={() => newRelease(product.id)} />}
          {!error && product && tab === "releases" && <ReleasesTabV3 key={product.id} product={product} releases={releases.filter((r) => r.productId === product.id)} onRestore={() => setRestoreFor(product)}
            onReadmeUpdate={() => overviewAction(product, "readmeUpdate")} onOpenRelease={openRelease} notify={setNotice} />}
          {!error && product && tab === "files" && <FilesTabV3 key={product.id} product={product} onChanged={() => { reload(); checkLocal(product.id); checkServer(product.id); }} onEdit={() => setSheet({ kind: "edit", productId: product.id })}
            onNewRelease={() => overviewAction(product, "newRelease")} onReadmeUpdate={() => overviewAction(product, "readmeUpdate")} />}
        </div>
        <TranscriptDrawer productId={product?.id} open={transcriptOpen && !!product} onClose={() => setTranscriptOpen(false)} />
      </section>
      {confirmDelete && (
        <div className="scrim" onClick={() => { setConfirmDelete(undefined); setDeleteError(undefined); }}>
          <div className="card sheet" onClick={(e) => e.stopPropagation()}>
            <h3>Delete {confirmDelete.name}?</h3>
            <p className="muted">The product, its release history and its stored SVN password are removed. The SVN working copy and release manifests on disk are kept.</p>
            <label className="check" style={{ display: "flex", gap: 8, alignItems: "flex-start", margin: "10px 0" }}>
              <input type="checkbox" checked={trashWorkingCopy} disabled={deleting} onChange={(e) => setTrashWorkingCopy(e.target.checked)} />
              <span>Also move the working copy to the {trashName()}<br /><span className="muted">Off: the folder stays on disk and can be added again later.</span></span>
            </label>
            {deleteError && <p className="selectable" style={{ color: "var(--red)" }}>{deleteError}</p>}
            <div className="actions">
              <button className="btn" disabled={deleting} onClick={() => { setConfirmDelete(undefined); setDeleteError(undefined); }}>Cancel</button>
              <button className="btn danger" disabled={deleting} onClick={async () => {
                const doomed = confirmDelete;
                setDeleting(true);
                try {
                  await productsApi.delete(doomed.id, trashWorkingCopy);
                  setConfirmDelete(undefined); setDeleteError(undefined);
                  setSelection((s) => (s.kind === "product" && s.id === doomed.id ? { kind: "overview" } : s));
                  reload();
                } catch (e) { setDeleteError(errorText(e)); }
                finally { setDeleting(false); }
              }}>{deleting ? <><span className="spinner" style={{ marginRight: 6 }} />Removing…</> : "Delete Product and History"}</button>
            </div>
          </div>
        </div>
      )}
      {chooseVersionFor && (
        <ChooseVersionSheet product={chooseVersionFor} onClose={() => setChooseVersionFor(undefined)}
          onPick={(version) => { const p = chooseVersionFor; setChooseVersionFor(undefined); downloadVersion(p, version, setNotice); }} />
      )}
      {compareFor && (
        <CompareSheet product={compareFor} onClose={() => setCompareFor(undefined)} onChecked={(c) => setChecked(compareFor.id, c)}
          onUpdate={() => runAction(compareFor, { kind: "workingCopy", action: "update" })} onEdit={() => setSheet({ kind: "edit", productId: compareFor.id })} />
      )}
      <NoticeBar notice={notice} platform={info?.platform} onClose={closeNotice} />
      {addProduct && (
        <AddProductSheet initialPath={addProduct.path} onClose={() => setAddProduct(undefined)} notify={setNotice}
          onManual={() => { setAddProduct(undefined); setSheet({ kind: "add", screen: "manual" }); }}
          onAdded={(id, openIt) => { reload(); if (openIt) { setSelection({ kind: "product", id }); setTab("overview"); } }} />
      )}
      {contextMenu && <ContextMenu key={`${contextMenu.x},${contextMenu.y}`} request={contextMenu} onClose={closeContextMenu} />}
      {restoreFor && (
        <RestoreSheet product={restoreFor} canStart={!!svn?.version && !svn.problem} autoStart={restoreAuto} onClose={() => setRestoreFor(undefined)}
          onStart={(request) => {
            setRestoreFor(undefined);
            setRestoreRun(request);
            setSelection({ kind: "newRelease", productId: request.productId });
          }} />
      )}
      {bump && (
        <BumpSheet product={bump.product} folder={bump.folder} onClose={() => setBump(undefined)}
          onApplied={() => { bump.onApplied?.(); reload(); }} />
      )}
      {sheet && (
        <ProductSheet key={sheet.kind === "edit" ? sheet.productId : "add"} request={sheet} platform={info?.platform}
          onClose={() => setSheet(undefined)} onSaved={() => { if (sheet.kind === "edit") setLoginFailed((old) => ({ ...old, [sheet.productId]: false })); setSheet(undefined); reload(); }} />
      )}
      {paletteOpen && <CommandPalette items={paletteItems()} onClose={() => setPaletteOpen(false)} />}
    </div>
  );
}
