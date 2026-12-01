import { useEffect, useRef, useState } from "react";
import { api, errorText, Product, productMenuApi, productTabs, svnKind, WorkingCopyChange, WorkingCopyState } from "../api";
import { takeWorkingCopyAction, trashName } from "./workingCopyRequests";

/** `/Users/me/x` → `~/x`, as Swift's `abbreviatingWithTildeInPath`. */
function tilde(path: string): string {
  const home = /^\/Users\/[^/]+/.exec(path)?.[0];
  return home ? "~" + path.slice(home.length) : path;
}

function host(url: string): string | undefined {
  try { return new URL(url).host || undefined; } catch { return undefined; }
}

/** The working copy's state and actions (Update, Revert, Clean Up, Fresh Checkout, conflicts) for the Files tab. */
export function useWorkingCopy(product: Product, onChanged: () => void, onEdit?: () => void, onIncoming?: () => void) {
  const [state, setState] = useState<WorkingCopyState>();
  const [loadError, setLoadError] = useState<{ text: string; kind?: string }>();
  const [busy, setBusy] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [confirmRevert, setConfirmRevert] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [confirmFresh, setConfirmFresh] = useState(false);
  /** The section's heading, scrolled into view when the product menu asks for an action. */
  const anchor = useRef<HTMLDivElement>(null);

  async function load() {
    try { setState(await productTabs.workingCopy(product.id)); setLoadError(undefined); }
    catch (e) { setLoadError({ text: errorText(e), kind: svnKind(e) }); }
  }
  useEffect(() => { setState(undefined); setLoadError(undefined); setMessage(undefined); load(); }, [product.id]);

  async function run(label: string, action: () => Promise<unknown>, failure: string) {
    setBusy(label); setMessage(undefined);
    try {
      const result = await action();
      if (result === "vacuumed") setMessage("Freed the space taken by unused pristine copies.");
      else if (result && typeof result === "object" && "message" in result) setMessage((result as { message: string }).message);
      else if (typeof result === "string") { setMessage(`Backed up to ${result}`); api.reveal(result).catch(() => {}); }
      if (result && typeof result === "object" && "changes" in result) {
        const next = result as WorkingCopyState;
        setState((old) => ({ ...next, folderExists: old?.folderExists ?? true })); setLoadError(undefined);
        if (label === "Updating" && next.changes.some((c) => c.isConflict || c.isTreeConflict)) setResolving(true);
      } else await load();
      onChanged();
    } catch (e) {
      // Swift shows the error, then reads the working copy again (which may show a problem card).
      setMessage(`${failure}: ${errorText(e)}`);
      if (svnKind(e)) setLoadError({ text: errorText(e), kind: svnKind(e) });
      await load().catch(() => {});
    } finally {
      setBusy(undefined);
    }
  }

  const update = () => run("Updating", () => productTabs.update(product.id), "Could not update the working copy");
  const folder = tilde(product.workingCopyPath);
  const conflicts = state?.changes.filter((c) => c.isConflict || c.isTreeConflict) ?? [];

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
        <button className="btn blue" disabled={!!busy} onClick={() => run("Cleaning Up", () => productTabs.cleanUp(product.id), "Could not clean up the working copy")}>{busy === "Cleaning Up" ? "Cleaning Up…" : "Clean Up"}</button>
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

  const freshCheckout = () => run("Checking Out Again", async () => {
    const { backup, kept } = await productMenuApi.freshCheckout(product.id);
    const old = kept ? ` The old working copy couldn't be moved to the ${trashName()}; it is at ${kept}.` : ` The old working copy is in the ${trashName()}.`;
    return { message: `Checked out again from WordPress.org.${backup ? ` Local changes were backed up to ${backup}.` : ""}${old}` };
  }, "Could not check out again");

  const sheets = (
    <>
      {confirmFresh && (
        <div className="scrim" onClick={() => setConfirmFresh(false)}>
          <div className="card sheet" onClick={(e) => e.stopPropagation()}>
            <h3>Replace the working copy with a fresh checkout?</h3>
            <p className="muted">Use this when the working copy is damaged or far behind. Every changed, added, unversioned and ignored file plus the svn diff is copied into the Backups folder first, the old working copy goes to the {trashName()}, and trunk and the tag list are checked out again from WordPress.org. Nothing on the server changes.</p>
            <div className="actions"><button className="btn" onClick={() => setConfirmFresh(false)}>Cancel</button>
              <button className="btn danger" onClick={() => { setConfirmFresh(false); freshCheckout(); }}>Back Up and Check Out Again</button></div>
          </div>
        </div>
      )}
      {confirmRevert && (
        <div className="scrim" onClick={() => setConfirmRevert(false)}>
          <div className="card sheet" onClick={(e) => e.stopPropagation()}>
            <h3>Revert all local changes in the working copy?</h3>
            <p className="muted">Every changed, added, unversioned and ignored file plus the svn diff is copied into the Backups folder first. If any backup step fails, nothing is reverted.</p>
            <div className="actions"><button className="btn" onClick={() => setConfirmRevert(false)}>Cancel</button>
              <button className="btn danger" onClick={() => { setConfirmRevert(false); run("Reverting", () => productTabs.revert(product.id), "Could not revert the working copy"); }}>Back Up and Revert</button></div>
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

  // Product menu requests (workingCopyRequests.ts), taken once the working copy has been read.
  useEffect(() => {
    const take = () => {
      if (!state || busy) return;
      const action = takeWorkingCopyAction(product.id);
      if (!action) return;
      anchor.current?.scrollIntoView({ block: "start", behavior: "smooth" });
      if (action === "update") update();
      else if (action === "revert") { if (state.exists && state.changes.length > 0) setConfirmRevert(true); else setMessage("There are no local changes to revert."); }
      else if (action === "cleanUp") run("Cleaning Up", () => productTabs.cleanUp(product.id), "Could not clean up the working copy");
      else if (action === "vacuum") run("Freeing Space", () => productTabs.vacuum(product.id).then(() => "vacuumed"), "Could not free space");
      else if (action === "freshCheckout") setConfirmFresh(true);
      else if (action === "incoming") onIncoming?.();
    };
    take();
    window.addEventListener("rd-working-copy-request", take);
    return () => window.removeEventListener("rd-working-copy-request", take);
  });

  const cleanUp = () => run("Cleaning Up", () => productTabs.cleanUp(product.id), "Could not clean up the working copy");
  const vacuum = () => run("Freeing Space", () => productTabs.vacuum(product.id).then(() => "vacuumed"), "Could not free space");
  return {
    state, loadError, busy, message, problem, actions, conflictCard, sheets, load, run, anchor,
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
