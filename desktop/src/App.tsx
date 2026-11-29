import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { api, AppInfo, bumpApi, errorText, Product, productsApi, productTabs, ReleaseRow, restoreApi, ServerComparison, SvnStatus, UiTestRelease } from "./api";
import { Sidebar, shortName } from "./components/Sidebar";
import { Toolbar } from "./components/Toolbar";
import { RefreshIcon, TerminalIcon, UpdateIcon } from "./components/Icons";
import { Overview } from "./screens/Overview";
import { ProductTabs, ProductView, useProductTab } from "./screens/ProductView";
import { History } from "./screens/History";
import { ActivityTab, FilesTab, ReleasesTab } from "./screens/ProductTabs";
import { TranscriptDrawer } from "./components/Transcript";
import { NewRelease } from "./screens/NewRelease";
import { ProductSheet, SheetRequest } from "./screens/ProductSheet";
import { BumpSheet, RestoreRequest, RestoreSheet } from "./screens/RestoreBump";
import { UpdateToolbarButton, useUpdateStatus } from "./updates/UpdateWindow";
import { ago } from "./screens/format";

export type Selection =
  | { kind: "overview" }
  | { kind: "newRelease"; productId?: string }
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
  const startRelease = useCallback((path?: string, productId?: string) => {
    if (path) setPendingSource(path);
    setSelection({ kind: "newRelease", productId });
  }, []);
  const [deleteError, setDeleteError] = useState<string>();
  const openRelease = useCallback((id: string) => { setResumeId(id); setSelection({ kind: "newRelease" }); }, []);

  // How each working copy compares with WordPress.org: one read-only `svn info` per product, on launch and on request.
  const [server, setServer] = useState<Record<string, ServerComparison & { checkedAt: number }>>({});
  const checkServer = useCallback((id: string) => {
    productTabs.compareWithServer(id).then(
      (c) => setServer((old) => ({ ...old, [id]: { ...c, checkedAt: Date.now() } })),
      (e) => setServer((old) => ({ ...old, [id]: { behind: false, problem: errorText(e), checkedAt: Date.now() } })));
  }, []);
  // Sidebar marks: local changes (local `svn status`) and unread commits (scoped `svn log`, which also notifies).
  const [localChanges, setLocalChanges] = useState<Record<string, number>>({});
  const [unread, setUnread] = useState<Record<string, number>>({});
  const checkLocal = useCallback((id: string) => {
    productTabs.workingCopy(id).then((s) => setLocalChanges((old) => ({ ...old, [id]: s.exists ? s.changes.length : 0 })), () => {});
  }, []);
  const checkActivity = useCallback((id: string) => {
    productTabs.activityStatus(id).then((s) => setUnread((old) => ({ ...old, [id]: s.unread.length })), () => {});
  }, []);
  const checkProduct = useCallback((id: string) => { checkServer(id); checkLocal(id); checkActivity(id); }, [checkServer, checkLocal, checkActivity]);
  // For the ⌘R shortcut, which is registered once.
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const checkProductRef = useRef(checkProduct);
  checkProductRef.current = checkProduct;
  const productIds = products.map((p) => p.id).join(",");
  useEffect(() => {
    const ids = productIds.split(",").filter(Boolean);
    ids.forEach(checkProduct);
    // Preparing updates the working copy and publishing commits, so the marks change at these steps.
    const settled = ["previewed", "completed", "failed", "cancelled", "recoveryRequired"];
    const offPipeline = listen<{ state: string }>("pipeline-event", (e) => { if (settled.includes(e.payload.state)) ids.forEach(checkProduct); });
    // Every 30 minutes, like the research's polled activity feed; each check is one read-only svn call.
    const timer = setInterval(() => ids.forEach(checkProduct), 30 * 60_000);
    return () => { clearInterval(timer); offPipeline.then((f) => f()); };
  }, [productIds, checkProduct]);

  const reload = useCallback(async () => {
    try {
      const [p, r] = await Promise.all([api.products(), api.releases()]);
      setProducts(p);
      setReleases(r);
      setError(undefined);
      setRefreshedAt(Date.now());
    } catch (e) {
      setError(String(e));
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
      // ⌥⌘U: Update the working copy of the product on screen (research shortcut list).
      if ((e.metaKey || e.ctrlKey) && e.altKey && !e.shiftKey && e.code === "KeyU") {
        e.preventDefault(); window.dispatchEvent(new Event("rd-update-working-copy")); return;
      }
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      // ⌘R: refresh everything on screen, including the server checks.
      if (e.key.toLowerCase() === "r" && !e.shiftKey) {
        e.preventDefault(); reload(); window.dispatchEvent(new Event("rd-refresh"));
        if (selectionRef.current.kind === "product") checkProductRef.current(selectionRef.current.id);
        return;
      }
      const key = e.key.toLowerCase();
      if (key === "n" && e.shiftKey) { e.preventDefault(); setSheet((s) => s ?? { kind: "add" }); return; }
      if (e.shiftKey) return;
      if (key === "n") { e.preventDefault(); setSelection((s) => ({ kind: "newRelease", productId: s.kind === "product" ? s.id : undefined })); }
      else if (key === "1") { e.preventDefault(); setSelection({ kind: "overview" }); }
      else if (key === "2") { e.preventDefault(); setSelection((s) => s.kind === "product" ? s : firstProduct.current ? { kind: "product", id: firstProduct.current } : s); }
      else if (key === "3") { e.preventDefault(); setSelection({ kind: "newRelease" }); }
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

  // Debug launch hooks: open Restore or Bump once the products are loaded.
  useEffect(() => {
    const { restore, bump } = testHooks;
    const restoreProduct = restore && products.find((p) => p.id === restore.productId);
    if (restoreProduct) { setRestoreAuto(restore!.auto); setRestoreFor(restoreProduct); setTestHooks((h) => ({ ...h, restore: null })); }
    const bumpProduct = bump && products.find((p) => p.id === bump.productId);
    if (bumpProduct) { setBump({ product: bumpProduct, folder: bump!.folder }); setTestHooks((h) => ({ ...h, bump: null })); }
  }, [testHooks, products]);

  const product = selection.kind === "product" ? products.find((p) => p.id === selection.id) : undefined;
  const fresh = refreshedAt ? `Refreshed ${ago(refreshedAt)}` : "Loading…";
  const title = product ? shortName(product.name) : selection.kind === "history" ? "History" : selection.kind === "newRelease" ? "New Release" : "Overview";

  return (
    <div className={`window platform-${info?.platform ?? "unknown"}`}>
      <Sidebar products={products} selection={selection} onSelect={(s) => { setSelection(s); setTab("overview"); setHistoryFocus(undefined); }} svn={svn} info={info} onAddProduct={() => setSheet({ kind: "add" })}
        releases={releases} onEditProduct={(id) => setSheet({ kind: "edit", productId: id })} onDeleteProduct={setConfirmDelete}
        marks={(id) => ({ local: localChanges[id] ?? 0, unread: unread[id] ?? 0, behind: !!server[id]?.behind, problem: server[id]?.problem })} />
      <section className="main">
        <Toolbar title={title} subtitle={fresh}>
          {product && <ProductTabs tab={tab} onChange={setTab} />}
          <span className="spacer" data-tauri-drag-region />
          <UpdateToolbarButton status={updateStatus} />
          <div className="tb-group">
            <button className="tb-btn" title="Refresh" onClick={reload}><RefreshIcon /></button>
            {product && <button className="tb-btn" title="Working copy" onClick={() => setTab("files")}><UpdateIcon />Files</button>}
            {product && <button className={`tb-btn ${transcriptOpen ? "on" : ""}`} title="Transcript" onClick={() => setTranscriptOpen((o) => !o)}><TerminalIcon /></button>}
          </div>
          <button className="btn blue" title="New Release (⌘N)" disabled={products.length === 0} onClick={() => setSelection({ kind: "newRelease", productId: product?.id })}>New Release…</button>
        </Toolbar>
        <div className="content">
          {error && <div className="pad"><div className="card"><b>Couldn't read ReleaseDock's data.</b><p className="muted selectable">{error}</p>
            <div className="actions" style={{ marginTop: 10 }}><button className="btn" onClick={() => api.quit()}>Quit</button></div></div></div>}
          {!error && selection.kind === "overview" && <Overview products={products} releases={releases} onOpenProduct={(id) => setSelection({ kind: "product", id })} onOpenRelease={openRelease} svn={svn} onCheckSvn={() => api.svnStatus().then(setSvn)}
            onStartRelease={startRelease} onAddProduct={() => setSheet({ kind: "add" })} />}
          {!error && selection.kind === "history" && <History releases={releases} products={products} onChanged={reload} onOpenRelease={openRelease} focus={historyFocus} />}
          {/* Always mounted: a prepared release survives switching sections (Swift keeps it in AppModel). */}
          {!error && products.length === 0 && selection.kind === "newRelease" && (
            <div className="pad"><div className="card empty-card">
              <b>No products</b><span className="muted">Add a plugin or theme before releasing.</span>
              <button className="btn blue" onClick={() => setSheet({ kind: "add" })}>Add Product…</button>
            </div></div>
          )}
          {!error && products.length > 0 && (
            <NewRelease visible={selection.kind === "newRelease"} releaseRows={releases}
              products={products} requestedProductId={selection.kind === "newRelease" ? selection.productId : undefined}
              resumeId={resumeId} onResumeTaken={() => setResumeId(undefined)}
              pendingSource={pendingSource} onPendingTaken={() => setPendingSource(undefined)}
              svnInstalled={!!svn?.version} onChanged={reload} onViewHistory={() => setSelection({ kind: "history" })}
              autoRun={autoRun} restore={restoreRun} onRestoreTaken={() => setRestoreRun(undefined)}
              onBump={(p, folder, onApplied) => setBump({ product: p, folder, onApplied })} />
          )}
          {!error && product && tab === "overview" && <ProductView product={product} releases={releases.filter((r) => r.productId === product.id)} tab={tab}
            onEdit={() => setSheet({ kind: "edit", productId: product.id })}
            onBump={(folder) => setBump({ product, folder })}
            onRestore={() => setRestoreFor(product)} onDelete={() => setConfirmDelete(product)}
            onOpenHistory={(id) => { setHistoryFocus(id); setSelection({ kind: "history" }); }}
            onChanged={reload} server={server[product.id]} onCheckServer={() => { checkServer(product.id); checkLocal(product.id); }} />}
          {!error && product && tab === "activity" && <ActivityTab key={product.id} product={product} onRead={() => checkActivity(product.id)} />}
          {!error && product && tab === "releases" && <ReleasesTab key={product.id} product={product} />}
          {!error && product && tab === "files" && <FilesTab key={product.id} product={product} onChanged={reload} onEdit={() => setSheet({ kind: "edit", productId: product.id })} />}
        </div>
        <TranscriptDrawer productId={product?.id} open={transcriptOpen && !!product} onClose={() => setTranscriptOpen(false)} />
      </section>
      {confirmDelete && (
        <div className="scrim" onClick={() => { setConfirmDelete(undefined); setDeleteError(undefined); }}>
          <div className="card sheet" onClick={(e) => e.stopPropagation()}>
            <h3>Delete {confirmDelete.name}?</h3>
            <p className="muted">The product, its release history and its stored SVN password are removed. The SVN working copy and release manifests on disk are kept.</p>
            {deleteError && <p className="problem-text selectable">{deleteError}</p>}
            <div className="actions">
              <button className="btn" onClick={() => { setConfirmDelete(undefined); setDeleteError(undefined); }}>Cancel</button>
              <button className="btn danger" onClick={async () => {
                const doomed = confirmDelete;
                try {
                  await productsApi.delete(doomed.id);
                  setConfirmDelete(undefined); setDeleteError(undefined);
                  setSelection((s) => (s.kind === "product" && s.id === doomed.id ? { kind: "overview" } : s));
                  reload();
                } catch (e) { setDeleteError(String(e)); }
              }}>Delete Product and History</button>
            </div>
          </div>
        </div>
      )}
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
          onClose={() => setSheet(undefined)} onSaved={() => { setSheet(undefined); reload(); }} />
      )}
    </div>
  );
}
