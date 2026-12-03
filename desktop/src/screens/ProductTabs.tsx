import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, errorText, Product, productMenuApi, productTabs, svnKind, WorkingCopyChange, WorkingCopyProgress, WorkingCopyState } from "../api";
import { Operation, OperationCard, OperationStep } from "../components/OperationCard";
import { shortName } from "../components/Sidebar";
import { takeWorkingCopyAction, trashName } from "./workingCopyRequests";

/** `/Users/me/x` → `~/x`, as Swift's `abbreviatingWithTildeInPath`. */
function tilde(path: string): string {
  const home = /^\/Users\/[^/]+/.exec(path)?.[0];
  return home ? "~" + path.slice(home.length) : path;
}

function host(url: string): string | undefined {
  try { return new URL(url).host || undefined; } catch { return undefined; }
}

function kb(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

/** "11 updated, 2 added, 1 deleted" from svn's per-file lines. */
function fileSummary(p?: WorkingCopyProgress) {
  if (!p) return "";
  return [p.updated && `${p.updated} updated`, p.added && `${p.added} added`, p.deleted && `${p.deleted} deleted`, p.conflicted && `${p.conflicted} in conflict`].filter(Boolean).join(", ");
}

/** The working copy's state and actions (Update, Revert, Clean Up, Fresh Checkout, conflicts) for the Files tab.
 *  Each action reports in the operation card (design-preview/menu-action-progress.html). */
export function useWorkingCopy(product: Product, onChanged: () => void, onEdit?: () => void, onIncoming?: () => void) {
  const [state, setState] = useState<WorkingCopyState>();
  const [loadError, setLoadError] = useState<{ text: string; kind?: string }>();
  const [busy, setBusy] = useState<string>();
  const [op, setOp] = useState<Operation>();
  const [confirmRevert, setConfirmRevert] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [confirmFresh, setConfirmFresh] = useState(false);
  /** The section's heading, scrolled into view when the product menu asks for an action. */
  const anchor = useRef<HTMLDivElement>(null);
  /** svn's per-file lines of the running action, counted by the app (wc_progress.rs). */
  const progress = useRef<WorkingCopyProgress | undefined>(undefined);
  const [, setTick] = useState(0);

  useEffect(() => {
    const off = listen<WorkingCopyProgress>("working-copy-progress", (e) => {
      if (e.payload.productId !== product.id) return;
      progress.current = e.payload; setTick((n) => n + 1);
    });
    return () => { off.then((f) => f()); };
  }, [product.id]);

  async function load() {
    try { setState(await productTabs.workingCopy(product.id)); setLoadError(undefined); }
    catch (e) { setLoadError({ text: errorText(e), kind: svnKind(e) }); }
  }
  useEffect(() => { setState(undefined); setLoadError(undefined); setOp(undefined); load(); }, [product.id]);

  const folder = tilde(product.workingCopyPath);
  const note = (title: string, detail?: string) => setOp({ state: "done", title, detail, startedAt: Date.now(), endedAt: Date.now() });

  /** Runs one action: the card shows `running` until it ends, then what `finish` makes of the result. */
  async function run<T>(label: string, running: Omit<Operation, "state" | "startedAt">, action: () => Promise<T>,
    finish: (result: T, p?: WorkingCopyProgress) => Omit<Operation, "startedAt">, failure: string) {
    const startedAt = Date.now();
    progress.current = undefined;
    setBusy(label); setOp({ ...running, state: "running", startedAt });
    try {
      const result = await action();
      const done = finish(result, progress.current);
      setOp({ ...done, startedAt, endedAt: Date.now() });
      if (result && typeof result === "object" && "changes" in result) {
        const next = result as unknown as WorkingCopyState;
        setState((old) => ({ ...next, folderExists: old?.folderExists ?? true })); setLoadError(undefined);
        if (label === "Updating" && next.changes.some((c) => c.isConflict || c.isTreeConflict)) setResolving(true);
      } else await load();
      onChanged();
    } catch (e) {
      // Swift shows the error, then reads the working copy again (which may show a problem card).
      const kind = svnKind(e);
      setOp({ state: "failed", title: failure, detail: errorText(e), startedAt, endedAt: Date.now(),
        actions: kind === "workingCopyLocked" && label !== "Cleaning Up" ? <button className="btn sm" onClick={() => cleanUp()}>Clean Up</button> : undefined });
      if (kind) setLoadError({ text: errorText(e), kind });
      await load().catch(() => {});
    } finally {
      setBusy(undefined);
    }
  }

  // Swift's messages for these actions are kept as the card's text where it had one.
  const update = () => {
    const before = state?.revision;
    const checkingOut = state ? !state.exists : false;
    return run("Updating",
      checkingOut
        ? { title: "Checking out the working copy", command: <><b>svn checkout</b> {product.svnRepositoryURL}</> }
        : { title: "Updating the working copy", command: <><b>svn update</b> {folder}</> },
      () => productTabs.update(product.id),
      (next, p): Omit<Operation, "startedAt"> => {
        const conflicts = next.changes.filter((c) => c.isConflict || c.isTreeConflict).length;
        const kept = next.changes.length - conflicts;
        const summary = fileSummary(p);
        if (conflicts > 0) {
          return { state: "warn", title: `Updated with ${plural(conflicts, "conflict")}`, command: before && next.revision ? `r${before} → r${next.revision}` : undefined,
            detail: "These files changed both here and on WordPress.org. Choose which version to keep.",
            actions: <button className="btn sm blue" onClick={() => setResolving(true)}>Resolve Conflicts…</button> };
        }
        if (checkingOut) return { state: "done", title: next.revision ? `Checked out r${next.revision}` : "Checked out", command: p?.files ? `${plural(p.files, "file")} received` : undefined };
        if (!p?.files && before === next.revision) return { state: "done", title: "Already up to date", command: next.revision ? `r${next.revision}` : undefined, detail: "WordPress.org has nothing newer." };
        return { state: "done", title: next.revision ? `Updated to r${next.revision}` : "Updated", command: before && next.revision && before !== next.revision ? `from r${before}` : undefined,
          detail: <>{p?.files ? <><b>{p.files}</b> {p.files === 1 ? "file" : "files"} changed{summary ? `: ${summary}` : ""}.</> : "No files changed."}{kept > 0 ? ` Your ${plural(kept, "local change")} ${kept === 1 ? "was" : "were"} kept.` : ""}</> };
      }, "Couldn't update the working copy");
  };
  const conflicts = state?.changes.filter((c) => c.isConflict || c.isTreeConflict) ?? [];

  const cleanUp = () => run("Cleaning Up", { title: "Cleaning up", command: <><b>svn cleanup</b> {folder}</> },
    () => productTabs.cleanUp(product.id),
    () => ({ state: "done", title: "Cleaned up", command: "svn cleanup", detail: "The working copy is unlocked. You can update and release again." }),
    "Couldn't clean up the working copy");
  const vacuum = () => run("Freeing Space",
    { title: "Freeing up disk space", command: <><b>svn cleanup --vacuum-pristines</b> {folder}</>, detail: "Removing stored copies of file versions nothing uses any more. Your files don't change." },
    () => productTabs.vacuum(product.id),
    ({ before, after }) => before > after
      ? { state: "done", title: `Freed ${kb(before - after)}`, command: `.svn folder: ${kb(before)} → ${kb(after)}` }
      : { state: "done", title: "Nothing to free", command: `.svn folder: ${kb(after)}`, detail: "The working copy keeps no unused copies." },
    "Couldn't free up disk space");
  const revert = () => run("Reverting",
    { title: "Reverting local changes", command: <><b>svn revert</b> -R {folder}</> },
    () => productTabs.revert(product.id),
    (backup) => {
      if (backup) api.reveal(backup).catch(() => {});
      return { state: "done", title: "Reverted local changes", command: backup ? `Backed up to ${tilde(backup)}` : undefined,
        detail: "The working copy matches WordPress.org again.",
        actions: backup ? <button className="btn sm" onClick={() => api.reveal(backup).catch(() => {})}>Show Backup</button> : undefined };
    }, "Couldn't revert the working copy");
  const freshCheckout = () => run("Checking Out Again",
    { title: "Checking out again", command: <><b>svn checkout</b> {product.svnRepositoryURL}</> },
    () => productMenuApi.freshCheckout(product.id),
    ({ backup, kept }) => ({
      state: "done", title: "Checked out again from WordPress.org",
      detail: `${backup ? `Your local changes were backed up first. ` : ""}${kept ? `The old working copy couldn't be moved to the ${trashName()}; it is at ${tilde(kept)}.` : `The old working copy is in the ${trashName()}.`}`,
      actions: backup ? <button className="btn sm" onClick={() => api.reveal(backup).catch(() => {})}>Show Backup</button> : undefined,
    }), "Couldn't check out again");

  // While running, the card follows svn's lines: files received, and the step for actions with several.
  const live = progress.current;
  let shown = op;
  if (op?.state === "running" && busy) {
    // svn prints paths with the system's separator (\ on Windows); show them relative to the working copy, with /.
    const shownPath = live?.path?.replace(/\\/g, "/").replace(product.workingCopyPath.replace(/\\/g, "/").replace(/\/?$/, "/"), "");
    const received = live?.files ? <>Received <b>{live.files}</b> {live.files === 1 ? "file" : "files"}{shownPath ? <> · <span className="mono">{shownPath}</span></> : null}</> : op.detail;
    const step = (label: string, i: number, at: number) => ({ label, state: (i < at ? "done" : i === at ? "now" : "next") as OperationStep["state"] });
    if (busy === "Reverting") {
      const at = !live?.phase ? 0 : live.phase === "revert" ? 1 : 2;
      shown = { ...op, detail: live?.reverted ? <>Reverted <b>{live.reverted}</b> {live.reverted === 1 ? "file" : "files"}</> : undefined, steps: ["Back up", "Revert", "Update"].map((l, i) => step(l, i, at)) };
    } else if (busy === "Checking Out Again") {
      shown = { ...op, detail: received, steps: ["Back up", "Check out", `Move old copy to ${trashName()}`].map((l, i) => step(l, i, live?.files ? 1 : 0)) };
    } else if (busy === "Updating") {
      shown = { ...op, detail: received };
    }
  }

  // Swift `workingCopyProblem`: say why the working copy can't be read and offer the fix.
  let problem: React.ReactNode = null;
  if (state && !state.exists && state.folderExists === false && product.currentVersion) {
    problem = (
      <ProblemCard symbol="⌕" title="Working copy folder is missing" message={`${folder} was moved or deleted. Check it out again, or edit the product to point to its new location.`}>
        <button className="btn blue" disabled={!!busy} onClick={update}>Check Out Again</button>
        {onEdit && <button className="btn" onClick={onEdit}>Edit Product…</button>}
      </ProblemCard>
    );
  } else if (loadError?.kind === "network") {
    problem = (
      <ProblemCard symbol="⚠" red title={`Can't reach ${host(product.svnRepositoryURL) ?? "the SVN server"}`} message="Your computer is offline or the server isn't answering. Nothing was changed.">
        <button className="btn blue" onClick={() => load()}>Try Again</button>
      </ProblemCard>
    );
  } else if (loadError?.kind === "workingCopyLocked") {
    problem = (
      <ProblemCard symbol="🔒︎" title="The working copy is locked" message={`An earlier svn command was interrupted and left ${folder} locked. Clean Up releases the lock; your changes stay.`}>
        <button className="btn blue" disabled={!!busy} onClick={cleanUp}>{busy === "Cleaning Up" ? "Cleaning Up…" : "Clean Up"}</button>
      </ProblemCard>
    );
  } else if (loadError?.kind === "notAWorkingCopy") {
    problem = (
      <ProblemCard symbol="⊘" title="This folder isn't a working copy" message={`${folder} exists but has no .svn data. Choose another folder or check out into an empty one.`}>
        {onEdit && <button className="btn blue" onClick={onEdit}>Edit Product…</button>}
      </ProblemCard>
    );
  }

  const actions = busy ? <span className="progress-head"><span className="spinner" />{busy}…</span> : state ? (
    <>
      <button className="btn sm" title="svn update: bring the working copy to the latest WordPress.org revision. Local changes are kept; collisions become conflicts." onClick={update}>{state.exists ? "Update" : "Check Out"}</button>
      <button className="btn sm danger" title="Discard local changes and match the server. Everything changed is backed up first." disabled={!state.exists || state.changes.length === 0} onClick={() => setConfirmRevert(true)}>Revert…</button>
    </>
  ) : null;

  const conflictCard = conflicts.length > 0 && (
    <div className="card status-card">
      <span className="sym red">!</span>
      <div style={{ flex: 1 }}><b>Conflicts</b><p className="muted">{conflicts.length} file(s) changed both here and on WordPress.org. Choose which version to keep.</p></div>
      <button className="btn blue" style={{ flex: "none" }} disabled={!!busy} onClick={() => setResolving(true)}>Resolve…</button>
    </div>
  );

  // What Revert and Fresh Checkout would touch, named in their dialogs (research feature #17).
  const localChanges = state?.changes ?? [];
  const localCount = localChanges.length;
  const changeList = localCount > 0 && (
    <div className="mono faint selectable change-list">
      {localChanges.slice(0, 5).map((c) => <div key={c.path}>{c.status} · {c.path}</div>)}
      {localCount > 5 && <div>… and {localCount - 5} more</div>}
    </div>
  );
  const sheets = (
    <>
      {confirmFresh && (
        <div className="scrim" onClick={() => setConfirmFresh(false)}>
          <div className="card sheet" onClick={(e) => e.stopPropagation()}>
            <h3>Check out {shortName(product.name)} again?</h3>
            <p className="muted">Use this when the working copy is damaged or far behind. {localCount > 0 ? <><b>{plural(localCount, "local change")}</b> and the svn diff are copied into the Backups folder first.</> : "There are no local changes to back up."} The old working copy goes to the {trashName()}, and trunk and the tag list are checked out again from WordPress.org. Nothing on the server changes.</p>
            {changeList}
            <div className="actions"><button className="btn" onClick={() => setConfirmFresh(false)}>Cancel</button>
              <button className="btn danger" onClick={() => { setConfirmFresh(false); freshCheckout(); }}>Back Up and Check Out Again</button></div>
          </div>
        </div>
      )}
      {confirmRevert && (
        <div className="scrim" onClick={() => setConfirmRevert(false)}>
          <div className="card sheet" onClick={(e) => e.stopPropagation()}>
            <h3>Revert {plural(localCount, "local change")} in {shortName(product.name)}?</h3>
            {changeList}
            <p className="muted">Every changed, added, unversioned and ignored file plus the svn diff is copied into the Backups folder first; if any backup step fails, nothing is reverted. <b>The revert itself can't be undone</b>: the backup is how you get these changes back.</p>
            <div className="actions"><button className="btn" onClick={() => setConfirmRevert(false)}>Cancel</button>
              <button className="btn danger" onClick={() => { setConfirmRevert(false); revert(); }}>Back Up and Revert {plural(localCount, "File")}</button></div>
          </div>
        </div>
      )}
      {resolving && conflicts.length > 0 && (
        <ConflictSheet product={product} conflicts={conflicts} onClose={() => setResolving(false)}
          onResolved={(next) => { setState((old) => ({ ...next, folderExists: old?.folderExists ?? true })); onChanged(); }} />
      )}
    </>
  );

  // ⌘R refreshes and ⌥⌘U updates the working copy of the product on screen (App.tsx sends these).
  useEffect(() => {
    const refresh = () => { load(); };
    const updateNow = () => { if (!busy) update(); };
    window.addEventListener("rd-refresh", refresh);
    window.addEventListener("rd-update-working-copy", updateNow);
    return () => { window.removeEventListener("rd-refresh", refresh); window.removeEventListener("rd-update-working-copy", updateNow); };
  });

  // Product menu requests (workingCopyRequests.ts), taken once the working copy has been read — or couldn't be:
  // Clean Up is for exactly that case, and the other actions then report why they can't run.
  useEffect(() => {
    const take = () => {
      if ((!state && !loadError) || busy) return;
      const action = takeWorkingCopyAction(product.id);
      if (!action) return;
      anchor.current?.scrollIntoView({ block: "start", behavior: "smooth" });
      if (action === "cleanUp") cleanUp();
      else if (action === "incoming") onIncoming?.();
      else if (!state) setOp({ state: "failed", title: "Couldn't read the working copy", detail: loadError?.text, startedAt: Date.now(), endedAt: Date.now(),
        actions: loadError?.kind === "workingCopyLocked" ? <button className="btn sm" onClick={() => cleanUp()}>Clean Up</button> : undefined });
      else if (action === "update") update();
      else if (action === "revert") { if (state.exists && state.changes.length > 0) setConfirmRevert(true); else note("Nothing to revert", "There are no local changes to revert."); }
      else if (action === "vacuum") vacuum();
      else if (action === "freshCheckout") setConfirmFresh(true);
    };
    take();
    window.addEventListener("rd-working-copy-request", take);
    return () => window.removeEventListener("rd-working-copy-request", take);
  });

  const card = shown ? <OperationCard op={shown} onDismiss={shown.state === "running" ? undefined : () => setOp(undefined)} /> : null;
  return {
    state, loadError, busy, op, setOp, card, problem, actions, conflictCard, sheets, load, anchor,
    update, cleanUp, vacuum,
    askRevert: () => setConfirmRevert(true),
    askFreshCheckout: () => setConfirmFresh(true),
    resolve: () => setResolving(true),
  };
}

function ProblemCard({ symbol, title, message, red, children }: { symbol: string; title: string; message: string; red?: boolean; children?: React.ReactNode }) {
  return (
    <div className="card status-card" style={{ marginTop: 0 }}>
      <span className={`sym ${red ? "red" : "orange"}`}>{symbol}</span>
      <div style={{ flex: 1 }}><h3>{title}</h3><p className="muted selectable">{message}</p></div>
      <div className="actions" style={{ flex: "none", display: "flex", gap: 8 }}>{children}</div>
    </div>
  );
}

/** Swift `ConflictResolutionSheet`: one choice per file, the WordPress.org version by default. */
function ConflictSheet({ product, conflicts, onClose, onResolved }: {
  product: Product; conflicts: WorkingCopyChange[]; onClose: () => void; onResolved: (state: WorkingCopyState) => void;
}) {
  const [choices, setChoices] = useState<Record<string, "server" | "mine">>({});
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string>();
  const choice = (path: string) => choices[path] ?? "server";
  const setAll = (side: "server" | "mine") => setChoices(Object.fromEntries(conflicts.map((c) => [c.path, side])));

  async function resolve() {
    setWorking(true); setError(undefined);
    try {
      let backup: string | undefined;
      for (const side of ["server", "mine"] as const) {
        const paths = conflicts.map((c) => c.path).filter((p) => choice(p) === side);
        if (paths.length === 0) continue;
        const result = await productTabs.resolve(product.id, paths, side);
        backup = result.backup ?? backup;
        onResolved(result);
      }
      if (backup) api.reveal(backup).catch(() => {});
      onClose();
    } catch (e) {
      setError(errorText(e));
      productTabs.workingCopy(product.id).then(onResolved, () => {});
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="scrim" onClick={onClose}>
      <div className="card sheet conflict-sheet" onClick={(e) => e.stopPropagation()}>
        <h3>Resolve conflicts in {product.name}</h3>
        <p className="muted">These files changed both in your working copy and on WordPress.org. Releases are built from the server version, so taking it is usually right. Your local files are copied into the Backups folder first.</p>
        <div className="conflict-head"><b>{conflicts.length} conflict(s)</b><span className="spacer" />
          <button className="link" onClick={() => setAll("server")}>Use Server for All</button><span className="faint">·</span>
          <button className="link" onClick={() => setAll("mine")}>Keep Mine for All</button></div>
        <div className="card rows conflict-list">
          {conflicts.map((c) => (
            <div key={c.path} className="r">
              <div style={{ flex: 1, minWidth: 0 }}><div className="mono path" title={c.path}>{c.path}</div>
                <small className="muted">{c.isTreeConflict ? "Added, moved or deleted on one side" : "Edited on both sides"}</small></div>
              <div className="segmented">
                <button className={choice(c.path) === "server" ? "on" : ""} onClick={() => setChoices((s) => ({ ...s, [c.path]: "server" }))}>WordPress.org</button>
                <button className={choice(c.path) === "mine" ? "on" : ""} onClick={() => setChoices((s) => ({ ...s, [c.path]: "mine" }))}>Mine</button>
              </div>
            </div>
          ))}
        </div>
        {error && <p className="problem-text selectable">{error}</p>}
        <div className="actions"><button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn blue" disabled={working} onClick={resolve}>{working ? "Resolving…" : "Resolve"}</button></div>
      </div>
    </div>
  );
}
