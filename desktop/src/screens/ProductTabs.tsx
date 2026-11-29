import { useEffect, useState } from "react";
import { ActivityEntry, api, errorText, IncomingChange, Product, productTabs, ServerComparison, svnKind, TagRow, tracBase, VersionChange, WorkingCopyChange, WorkingCopyState } from "../api";
import { openUrl } from "@tauri-apps/plugin-opener";

/** Loads `load()` when `key` changes; returns [data, error, reload]. */
function useLoad<T>(load: () => Promise<T>, key: string): [T | undefined, string | undefined, () => void] {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    setError(undefined);
    load().then((d) => live && setData(d), (e) => live && setError(errorText(e)));
    return () => { live = false; };
  }, [key, version]);
  return [data, error, () => setVersion((v) => v + 1)];
}

function Problem({ text }: { text: string }) {
  return <div className="pad"><div className="card problem"><b>Couldn't reach the SVN repository.</b><p className="selectable">{text}</p></div></div>;
}

function Loading({ text }: { text: string }) {
  return <div className="pad"><div className="progress-head"><span className="spinner" />{text}</div></div>;
}

const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "short", year: "numeric" });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });

/** Commits to this product, grouped by day, newest first. */
export function ActivityTab({ product, onRead }: { product: Product; onRead?: () => void }) {
  const [entries, error] = useLoad(() => productTabs.activity(product.id), product.id);
  // Commits newer than the last one seen, not made by ReleaseDock, are unread (blue dot).
  const [unread, setUnread] = useState<Set<number>>(new Set());
  useEffect(() => {
    let live = true;
    setUnread(new Set());
    productTabs.activityStatus(product.id).then((s) => live && setUnread(new Set(s.unread)), () => {});
    return () => { live = false; };
  }, [product.id]);
  const markAllRead = () => {
    const newest = entries?.[0]?.revision;
    if (newest == null) return;
    productTabs.markActivityRead(product.id, newest).then(() => { setUnread(new Set()); onRead?.(); }, () => {});
  };
  if (error) return <Problem text={error} />;
  if (!entries) return <Loading text="Reading the SVN log…" />;
  if (entries.length === 0) return <div className="pad muted">No commits yet.</div>;
  const days = new Map<string, ActivityEntry[]>();
  for (const e of entries) {
    const day = e.date ? dayFormat.format(e.date) : "Unknown date";
    days.set(day, [...(days.get(day) ?? []), e]);
  }
  const unreadCount = entries.filter((e) => unread.has(e.revision)).length;
  return (
    <div>
      {unreadCount > 0 && (
        <div className="activity-bar"><span><b>{unreadCount} new commit{unreadCount === 1 ? "" : "s"}</b> since you last looked</span>
          <button className="btn sm" onClick={markAllRead}>Mark All Read</button></div>
      )}
      {[...days].map(([day, commits]) => (
        <div key={day}>
          <div className="day">{day}<span className="sum">{commits.length} commit{commits.length > 1 ? "s" : ""}{commits.some((c) => c.tag) ? ` · ${commits.filter((c) => c.tag).length} release` : ""}</span></div>
          <div className="commits">
            {commits.map((c) => (
              <div key={c.revision} className={`commit ${c.tag ? "release" : ""} ${unread.has(c.revision) ? "unread" : ""}`}>
                <div className="line1">
                  <span className="r">r{c.revision}</span> by {c.author ?? "unknown"}{c.date ? ` · ${timeFormat.format(c.date)}` : ""}
                  {c.tag && <span className="tag green">tags/{c.tag}</span>}
                  {c.byReleaseDock && <span className="tag blue">ReleaseDock</span>}
                </div>
                <div className="msg selectable">{c.message || <span className="faint">No message</span>}</div>
                <div className="chips">
                  {c.paths.slice(0, 6).map((p) => <span key={p.path} className="fchip"><i className={p.action}>{p.action}</i>{p.path}</span>)}
                  {c.paths.length > 6 && <span className="fchip more">+ {c.paths.length - 6} files</span>}
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
      <div className="feed-end">Showing the last {entries.length} commits to this plugin only</div>
    </div>
  );
}

const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Every released version (tags/), with the Stable tag marked. */
export function ReleasesTab({ product }: { product: Product }) {
  const [data, error] = useLoad(() => productTabs.releasedVersions(product.id), product.id);
  const [comparing, setComparing] = useState<{ from: string; to: string }>();
  if (error) return <Problem text={error} />;
  if (!data) return <Loading text="Listing tags…" />;
  const trac = tracBase(product.svnRepositoryURL);
  return (
    <div className="tbl-wrap" style={{ paddingTop: 10 }}>
      <table className="table">
        <thead><tr><th>Version</th><th>Released</th><th>Revision</th><th>By</th><th>Compare</th></tr></thead>
        <tbody>
          {data.tags.map((t: TagRow, i: number) => (
            <tr key={t.version}>
              <td><b>{t.version}</b> {t.version === data.stableTag && <span className="tag green">Stable</span>}</td>
              <td>{t.date ? dateFormat.format(t.date) : ""}</td>
              <td className="num">{t.revision ? `r${t.revision}` : ""}</td>
              <td>{t.author ?? ""} {t.byReleaseDock && <span className="tag blue">ReleaseDock</span>}</td>
              <td className="row-actions">
                <button className="link" title={`What changed in trunk since ${t.version}`} onClick={() => setComparing({ from: t.version, to: "trunk" })}>With Trunk</button>
                {data.tags[i + 1] && <button className="link" title={`What changed from ${data.tags[i + 1].version} to ${t.version}`} onClick={() => setComparing({ from: data.tags[i + 1].version, to: t.version })}>With {data.tags[i + 1].version}</button>}
                {trac && <button className="link web" title="Browse this version on WordPress.org Trac" onClick={() => openUrl(`${trac.host}/browser/${trac.slug}/tags/${t.version}`)}>Trac ↗</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="faint" style={{ fontSize: 11.5, margin: "10px 10px 24px" }}>
        {data.tags.length} versions in tags/, newest first (PHP version_compare). Stable tag from trunk/readme.txt: {data.stableTag ?? "not set"}.
      </p>
      {comparing && <CompareSheet product={product} from={comparing.from} to={comparing.to} onClose={() => setComparing(undefined)} />}
    </div>
  );
}

const statusLetter: Record<string, string> = { modified: "M", added: "A", deleted: "D", unversioned: "?", missing: "!", conflicted: "C", replaced: "R" };

/** `/Users/me/x` → `~/x`, as Swift's `abbreviatingWithTildeInPath`. */
function tilde(path: string): string {
  const home = /^\/Users\/[^/]+/.exec(path)?.[0];
  return home ? "~" + path.slice(home.length) : path;
}

function host(url: string): string | undefined {
  try { return new URL(url).host || undefined; } catch { return undefined; }
}

/** Local changes in the working copy, with Update, Revert, Clean Up and conflict resolution. */
/** The working copy's state and actions, shared by the Files tab and the product page's Working Copy section. */
function useWorkingCopy(product: Product, onChanged: () => void, onEdit?: () => void) {
  const [state, setState] = useState<WorkingCopyState>();
  const [loadError, setLoadError] = useState<{ text: string; kind?: string }>();
  const [busy, setBusy] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [confirmRevert, setConfirmRevert] = useState(false);
  const [resolving, setResolving] = useState(false);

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

  const sheets = (
    <>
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

  return { state, loadError, busy, message, problem, actions, conflictCard, sheets, load, run };
}

function ChangesTable({ changes }: { changes: WorkingCopyChange[] }) {
  return (
    <>
      <table className="table" style={{ marginTop: 10 }}>
        <thead><tr><th>Path</th><th>Status</th></tr></thead>
        <tbody>
          {changes.slice(0, 200).map((c) => (
            <tr key={c.path}>
              <td className="mono selectable">{c.path}</td>
              <td>{c.isConflict || c.isTreeConflict
                ? <span className="tag red">conflict</span>
                : <span className={`st ${statusLetter[c.status] === "A" ? "A" : statusLetter[c.status] === "D" ? "D" : statusLetter[c.status] === "?" ? "U" : "M"}`}><i>{statusLetter[c.status] ?? "M"}</i>{c.status}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {changes.length > 200 && <p className="hint">… and {changes.length - 200} more</p>}
    </>
  );
}

export function FilesTab({ product, onChanged, onEdit }: { product: Product; onChanged: () => void; onEdit?: () => void }) {
  const wc = useWorkingCopy(product, onChanged, onEdit);
  const { state, loadError, problem } = wc;
  if (!state && !loadError) return <Loading text="Reading the working copy…" />;
  if (!state && loadError && !problem) return <Problem text={loadError.text} />;
  return (
    <div className="pad">
      {problem}
      {state && (
        <div className="card wc-head" style={problem ? { marginTop: 12 } : undefined}>
          <div>
            <b>{!state.exists ? "Not checked out yet" : state.changes.length === 0 ? "Clean" : `${state.changes.length} local change(s)`}</b>
            <div className="muted mono selectable">{product.workingCopyPath}{state.revision ? ` · r${state.revision}` : ""}</div>
          </div>
          <span className="spacer" />
          {wc.actions}
        </div>
      )}
      {wc.message && <div className="card" style={{ marginTop: 10 }}><p className="muted selectable">{wc.message}</p></div>}
      {wc.conflictCard}
      {state && state.changes.length > 0 && <ChangesTable changes={state.changes} />}
      {wc.sheets}
    </div>
  );
}

/** The product page's Working Copy section: Swift's status row, plus how the copy compares with WordPress.org. */
export function WorkingCopySection({ product, onChanged, onEdit, server, onCheckServer }: {
  product: Product;
  onChanged: () => void;
  onEdit?: () => void;
  server?: ServerComparison & { checkedAt: number };
  /** Asks the server again (one read-only `svn info`). */
  onCheckServer: () => void;
}) {
  const wc = useWorkingCopy(product, () => { onChanged(); onCheckServer(); }, onEdit);
  const { state, loadError, problem } = wc;
  const [showChanges, setShowChanges] = useState(false);
  // "Show incoming changes": what Update would bring (read-only `svn status --show-updates`).
  const [incoming, setIncoming] = useState<{ loading?: boolean; changes?: IncomingChange[]; error?: string }>();
  useEffect(() => { setShowChanges(false); setIncoming(undefined); }, [product.id, server?.checkedAt]);
  const toggleIncoming = () => {
    if (incoming) { setIncoming(undefined); return; }
    setIncoming({ loading: true });
    productTabs.incoming(product.id).then((changes) => setIncoming({ changes }), (e) => setIncoming({ error: errorText(e) }));
  };
  const count = state?.changes.length ?? 0;
  const conflicts = state?.changes.filter((c) => c.isConflict || c.isTreeConflict).length ?? 0;
  return (
    <>
      <div className="h-sec" style={{ marginTop: 14 }}>Working Copy<span style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
        {state?.exists && <button className="btn sm" title="svn cleanup --vacuum-pristines: removes stored copies of file versions nothing uses any more. Your files don't change."
          disabled={!!wc.busy} onClick={() => wc.run("Freeing Space", () => productTabs.vacuum(product.id).then(() => "vacuumed"), "Could not free space")}>Free Space</button>}
        <button className="btn sm" title="Refresh the status (⌘R)" disabled={!!wc.busy} onClick={() => { wc.load(); onCheckServer(); }}>↻</button></span></div>
      {problem}
      {!state && loadError && !problem && <div className="card problem"><p className="selectable">{loadError.text}</p></div>}
      {(state || !loadError) && (
        <div className="card" style={problem ? { marginTop: 10 } : undefined}>
          <dl className="kv">
            <dt>Status</dt>
            <dd>{!state ? <span className="progress-head"><span className="spinner" />Reading the working copy…</span>
              : !state.exists ? <span className="muted">Not checked out yet</span>
              : <>
                {state.revision != null && <span className="mono muted">r{state.revision}</span>}
                <span className={`tag ${conflicts ? "red" : count ? "orange" : "green"}`} style={{ marginLeft: 6 }}>
                  {conflicts ? `${conflicts} conflict(s)` : count ? `${count} local change(s)` : "Clean"}</span>
              </>}
              <span style={{ marginLeft: "auto", display: "flex", gap: 6, flex: "none" }}>{wc.actions}</span></dd>
            <dt>Server</dt>
            <dd><ServerStatus server={server} />
              {server?.behind && state?.exists && <button className="link" style={{ marginLeft: 8, flex: "none" }} onClick={toggleIncoming}>{incoming ? "Hide incoming changes" : "Show incoming changes"}</button>}</dd>
            {count > 0 && <>
              <dt>Changes</dt>
              <dd><button className="link" onClick={() => setShowChanges((v) => !v)}>{showChanges ? "⌄ Hide" : "› Show"} {count} changed file{count === 1 ? "" : "s"}</button></dd>
            </>}
          </dl>
          {incoming?.loading && <p className="progress-head" style={{ marginTop: 10 }}><span className="spinner" />Asking WordPress.org what Update would change…</p>}
          {incoming?.error && <p className="selectable" style={{ color: "var(--red)", marginTop: 10 }}>{incoming.error}</p>}
          {incoming?.changes && (incoming.changes.length === 0
            ? <p className="muted" style={{ marginTop: 10 }}>Update changes no files in this working copy (the newer commits touch folders it doesn't check out).</p>
            : <><p className="sub-head">Update brings these from WordPress.org</p><IncomingTable changes={incoming.changes} /></>)}
          {showChanges && state && <><p className="sub-head">Changed here, not on WordPress.org</p><ChangesTable changes={state.changes} /></>}
        </div>
      )}
      {wc.message && <div className="card" style={{ marginTop: 10 }}><p className="muted selectable">{wc.message}</p></div>}
      {wc.conflictCard}
      {wc.sheets}
    </>
  );
}

function IncomingTable({ changes }: { changes: IncomingChange[] }) {
  return (
    <table className="table" style={{ marginTop: 10 }}>
      <thead><tr><th>Path</th><th>On the server</th></tr></thead>
      <tbody>
        {changes.slice(0, 200).map((c) => (
          <tr key={c.path}>
            <td className="mono selectable">{c.path}</td>
            <td><span className={`st ${statusLetter[c.status] === "A" ? "A" : statusLetter[c.status] === "D" ? "D" : "M"}`}><i>{statusLetter[c.status] ?? "M"}</i>{c.status}</span>
              {c.local && <span className="tag orange" style={{ marginLeft: 6 }} title="You changed this file too; Update merges the two and may report a conflict.">also changed here</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ServerStatus({ server }: { server?: ServerComparison & { checkedAt: number } }) {
  if (!server) return <span className="progress-head"><span className="spinner" />Checking WordPress.org…</span>;
  if (server.problem) return <span className="muted">Couldn't reach WordPress.org; nothing was changed.</span>;
  if (server.behind) {
    return <><span style={{ color: "var(--blue)" }}>↓ Newer changes on WordPress.org (r{server.serverRevision})</span>
      <span className="muted" style={{ marginLeft: 6 }}>· Update brings them in</span></>;
  }
  if (server.localRevision == null) return <span className="muted">Last change on WordPress.org: r{server.serverRevision}</span>;
  return <><span style={{ color: "var(--green)" }}>✓ Up to date with WordPress.org</span>
    {server.serverRevision != null && <span className="muted" style={{ marginLeft: 6 }}>· last change r{server.serverRevision}</span>}</>;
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

/** Research P1 #4: the files that differ between two versions; the full diff opens on Trac. */
function CompareSheet({ product, from, to, onClose }: { product: Product; from: string; to: string; onClose: () => void }) {
  const [changes, setChanges] = useState<VersionChange[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    productTabs.compareVersions(product.id, from, to).then((c) => live && setChanges(c), (e) => live && setError(errorText(e)));
    return () => { live = false; };
  }, [product.id, from, to]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const trac = tracBase(product.svnRepositoryURL);
  const path = (v: string) => encodeURIComponent(`/${trac?.slug}/${v === "trunk" ? "trunk" : `tags/${v}`}`);
  const files = changes?.filter((c) => !c.isDirectory) ?? [];
  return (
    <div className="scrim" onClick={onClose}>
      <div className="card sheet compare-sheet" onClick={(e) => e.stopPropagation()}>
        <h3>{from} → {to}</h3>
        {!changes && !error && <p className="progress-head"><span className="spinner" />Comparing on the server…</p>}
        {error && <p className="selectable" style={{ color: "var(--red)" }}>{error}</p>}
        {changes && (files.length === 0
          ? <p className="muted">No file differences.</p>
          : <>
            <p className="muted">{files.length} file{files.length === 1 ? "" : "s"} differ.</p>
            <div className="compare-list">
              <table className="table">
                <tbody>
                  {files.slice(0, 500).map((c) => (
                    <tr key={c.path}><td className="mono selectable">{c.path}</td>
                      <td><span className={`st ${statusLetter[c.status] === "A" ? "A" : statusLetter[c.status] === "D" ? "D" : "M"}`}><i>{statusLetter[c.status] ?? "M"}</i>{c.status}</span></td></tr>
                  ))}
                </tbody>
              </table>
              {files.length > 500 && <p className="hint">… and {files.length - 500} more</p>}
            </div>
          </>)}
        <div className="actions">
          {trac && <button className="btn" onClick={() => openUrl(`${trac.host}/changeset?old_path=${path(from)}&new_path=${path(to)}`)}>Open Full Diff in Trac ↗</button>}
          <span className="spacer" />
          <button className="btn blue" autoFocus onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}
