// The product's Files tab (design-preview/product-screen-v3.html): the working copy as a tree or as its changes, with
// filters, what's new on the server, a diff or image compare for the selected file, readme and asset checks, and the
// working-copy actions. Actions run through `useWorkingCopy`, so confirmations, backups and conflicts work as before.
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { api, errorText, IncomingChange, needsCredentials, Product, productTabs, screenApi, svnKind, TreeEntry, ValidationResult } from "../../api";
import { useWorkingCopy } from "../ProductTabs";
import { WaitingRows } from "../../components/OperationCard";
import { ContextMenu, ContextMenuRequest } from "../../components/ContextMenu";
import { ReviewSheet } from "./EditReview";
import { BlameView } from "./BlameView";

// The editor (CodeMirror and its languages) loads when a file is first opened for editing.
const FileEditor = lazy(() => import("./FileEditor"));
import { DiffView, parseDiff } from "./DiffView";
import { Blank, Ic, Skel, useAsync } from "./shared";

type Scope = "changes" | "all";
type Chip = "" | "changed" | "unversioned" | "conflicted" | "missing" | "server";

const LETTER: Record<string, string> = { modified: "M", added: "A", deleted: "D", replaced: "R", unversioned: "U", missing: "!", conflicted: "C", obstructed: "!", incomplete: "!" };
const LABEL: Record<string, string> = { modified: "Modified", added: "Added", deleted: "Deleted", replaced: "Replaced", unversioned: "Unversioned", missing: "Missing", conflicted: "Conflict", obstructed: "Obstructed", ignored: "Ignored" };
const IMAGE = /\.(png|jpe?g|gif|svg|webp)$/i;
const IS_MAC = /Mac/.test(navigator.platform || navigator.userAgent);
const CHANGED = ["modified", "added", "deleted", "replaced"];

function kb(bytes?: number | null) {
  if (bytes == null) return "";
  return bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function FilesTabV3({ product, onChanged, onEdit, onNewRelease, onReadmeUpdate }: {
  product: Product; onChanged: () => void; onEdit?: () => void; onNewRelease?: () => void; onReadmeUpdate?: () => void;
}) {
  /** The file open in the editor (design-preview/edit-file.html), and the one under review. */
  const [editing, setEditing] = useState<string>();
  /** The file shown with Show Authors (svn blame). */
  const [blaming, setBlaming] = useState<string>();
  const [reviewing, setReviewing] = useState<string>();
  const [rowMenu, setRowMenu] = useState<ContextMenuRequest>();
  const [incoming, setIncoming] = useState<{ loading?: boolean; changes?: IncomingChange[]; error?: string }>();
  const [chip, setChip] = useState<Chip>("");
  // The product menu's "Show Incoming Changes…" lands here: ask the server and show what it would bring.
  const wc = useWorkingCopy(product, onChanged, onEdit, () => { checkServer(); setChip("server"); });
  /** `svn status --show-updates`, reported in the operation card (design-preview/menu-action-progress.html §3). */
  function checkServer() {
    const startedAt = Date.now();
    setIncoming({ loading: true });
    wc.setOp({ state: "running", title: "Asking WordPress.org what's new", command: <><b>svn status --show-updates</b> {product.workingCopyPath.replace(/^\/Users\/[^/]+/, "~")}</>, startedAt });
    productTabs.incoming(product.id).then((changes) => {
      setIncoming({ changes });
      const n = changes.length;
      wc.setOp(n > 0
        ? { state: "done", title: `${n} ${n === 1 ? "file is" : "files are"} new on WordPress.org`, detail: "Update brings them into the working copy.", startedAt, endedAt: Date.now(),
          actions: <button className="btn sm blue" onClick={() => wc.update()}>Update Working Copy</button> }
        : { state: "done", title: "Nothing new on WordPress.org", detail: wc.state?.revision ? `Your working copy is at the latest revision, r${wc.state.revision}.` : "Your working copy is up to date.", startedAt, endedAt: Date.now() });
    }, (e) => {
      setIncoming({ error: errorText(e) });
      wc.setOp({ state: "failed", title: "Couldn't ask WordPress.org", detail: errorText(e), startedAt, endedAt: Date.now(),
        actions: svnKind(e) === "workingCopyLocked" ? <button className="btn sm" onClick={() => wc.cleanUp()}>Clean Up</button> : <button className="btn sm" onClick={() => checkServer()}>Try Again</button> });
    });
  }
  const stateKey = `${wc.state?.revision ?? ""}:${wc.state?.changes.map((c) => c.path + c.status).join(",") ?? ""}`;
  const tree = useAsync(() => screenApi.tree(product.id), `${product.id}:${stateKey}`);
  const health = useAsync(() => screenApi.health(product.id), `${product.id}:${stateKey}`);
  const [scope, setScope] = useState<Scope>("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string>();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set(["tags"]));
  // On first load, sub-folders start closed unless something inside them changed.
  const [opened, setOpened] = useState(false);
  const [committing, setCommitting] = useState(false);
  // What you typed survives Cancel, Back and a failed commit (research feature #9); a commit that lands clears it.
  const [trunkDraft, setTrunkDraft] = useState<{ message: string; chosen?: string[] }>({ message: "" });
  const [editMessages, setEditMessages] = useState<Record<string, string>>({});
  useEffect(() => {
    if (opened || !tree.data) return;
    setOpened(true);
    setCollapsed(new Set(["tags", ...tree.data.entries.filter((e) => e.dir && e.depth >= 1 && !e.changesInside).map((e) => e.path)]));
  }, [tree.data, opened]);

  const changes = wc.state?.changes ?? [];
  const statusOf = useMemo(() => new Map(changes.map((c) => [c.path.replace(/\\/g, "/"), c])), [changes]);
  const serverOf = useMemo(() => new Map((incoming?.changes ?? []).map((c) => [c.path.replace(/\\/g, "/"), c])), [incoming]);
  const counts = {
    changed: changes.filter((c) => CHANGED.includes(c.status) && !c.isConflict).length,
    unversioned: changes.filter((c) => c.status === "unversioned").length,
    conflicted: changes.filter((c) => c.isConflict || c.isTreeConflict).length,
    missing: changes.filter((c) => c.status === "missing").length,
    server: incoming?.changes?.length,
  };
  const chipMatches = (path: string) => {
    const c = statusOf.get(path);
    if (chip === "changed") return !!c && CHANGED.includes(c.status) && !c.isConflict;
    if (chip === "unversioned") return c?.status === "unversioned";
    if (chip === "conflicted") return !!c && (c.isConflict || c.isTreeConflict);
    if (chip === "missing") return c?.status === "missing";
    if (chip === "server") return serverOf.has(path);
    return true;
  };
  const q = query.trim().toLowerCase();

  // Rows: the tree (folders collapsible), or a flat list when showing changes or filtering.
  const entries = tree.data?.entries ?? [];
  const flat = scope === "changes" || !!chip || !!q;
  const rows: TreeEntry[] = useMemo(() => {
    if (flat) {
      const changedPaths = new Set([...statusOf.keys(), ...serverOf.keys()]);
      const stub = (path: string): TreeEntry => ({ path, name: path.split("/").pop() ?? path, depth: 0, dir: false, status: statusOf.get(path)?.status ?? null, changesInside: false });
      const files = entries.filter((e) => !e.dir);
      // Files added on the server aren't in the working copy yet; list them too.
      const serverOnly = [...serverOf.keys()].filter((path) => !files.some((e) => e.path === path)).map(stub);
      const base: TreeEntry[] = scope === "changes" && !chip
        ? [...changedPaths].map((path) => entries.find((e) => e.path === path) ?? stub(path))
        : [...files, ...serverOnly];
      return base.filter((e) => chipMatches(e.path) && (!q || e.path.toLowerCase().includes(q))).sort((a, b) => a.path.localeCompare(b.path));
    }
    const hidden = (path: string) => [...collapsed].some((c) => path.startsWith(c + "/"));
    return entries.filter((e) => !hidden(e.path));
  }, [entries, flat, scope, chip, q, collapsed, statusOf, serverOf]);

  const current = rows.find((r) => r.path === selected) ?? rows.find((r) => !r.dir && (statusOf.has(r.path) || serverOf.has(r.path)));
  const toggle = (path: string) => setCollapsed((c) => { const n = new Set(c); if (n.has(path)) n.delete(path); else n.add(path); return n; });
  const reveal = (path: string) => api.reveal(`${product.workingCopyPath}/${path}`).catch(() => {});
  const busy = wc.busy;

  /** Commits the edited file to trunk; the operation card shows it running and the revision it got. */
  async function commitEdited(path: string, message: string) {
    setReviewing(undefined); setEditing(undefined);
    const startedAt = Date.now();
    const stable = health.data?.readmeFacts.stableTag ?? undefined;
    wc.setOp({ state: "running", title: `Committing ${path}`, command: <><b>svn commit</b> {path}</>, startedAt });
    try {
      const revision = await screenApi.commitToTrunk(product.id, [path], message);
      setEditMessages((m) => { const next = { ...m }; delete next[path]; return next; });
      wc.setOp({ state: "done", title: `Committed r${revision} to trunk`, command: message, startedAt, endedAt: Date.now(),
        detail: `Sites keep getting ${stable ?? "the Stable tag"} until you release a new version.`,
        actions: onNewRelease ? <button className="btn sm" onClick={onNewRelease}>Release as New Version…</button> : undefined });
    } catch (e) {
      wc.setOp({ state: "failed", title: `Couldn't commit ${path}`, detail: errorText(e), startedAt, endedAt: Date.now(),
        actions: needsCredentials(e) && onEdit ? <button className="btn sm" onClick={onEdit}>Save the SVN password…</button> : <button className="btn sm" onClick={() => setEditing(path)}>Open Again</button> });
    }
    wc.load(); onChanged();
  }
  const canEdit = (e?: TreeEntry) => !!e && !e.dir && !IMAGE.test(e.name);
  // ⌘E edits the selected file.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (!(ev.metaKey || ev.ctrlKey) || ev.key.toLowerCase() !== "e" || editing) return;
      if (canEdit(current)) { ev.preventDefault(); setEditing(current!.path); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!wc.state && !wc.loadError) return <div className="pv3"><div className="pad">{[0, 1, 2, 3, 4, 5, 6, 7].map((i) => <Skel key={i} w="100%" h={14} mt={12} />)}</div></div>;
  if (wc.state && !wc.state.exists) {
    return (
      <div className="pv3">
        {wc.card && <div className="pad" style={{ paddingBottom: 0 }}>{wc.card}</div>}
        {wc.problem && <div className="pad">{wc.problem}</div>}
        <Blank icon="folder" title="Not checked out yet" text="ReleaseDock keeps a working copy with trunk in full and the tag list only. It's needed before the first release."
          action={<button className="btn blue" disabled={!!busy} onClick={wc.update}>{busy ? `${busy}…` : "Check Out"}</button>} />
        {wc.sheets}
      </div>
    );
  }

  if (blaming) {
    return (
      <div className="pv3" style={{ height: "100%", overflow: "auto" }}>
        <div className="pad"><BlameView product={product} path={blaming} onClose={() => setBlaming(undefined)} /></div>
      </div>
    );
  }

  if (editing) {
    return (
      <div className="pv3" style={{ height: "100%", overflow: "auto" }}>
        <div className="pad">
          <Suspense fallback={<div className="qe"><div className="qe-msg"><span className="spinner" /> Opening the editor…</div></div>}>
            <FileEditor product={product} path={editing} onClose={() => { setEditing(undefined); wc.load(); }} onReview={setReviewing}
              onNewRelease={onNewRelease} onReadmeUpdate={onReadmeUpdate} onResolve={() => { setEditing(undefined); wc.resolve(); }} onReveal={() => reveal(editing)} />
          </Suspense>
        </div>
        {reviewing && <ReviewSheet product={product} path={reviewing} stableTag={health.data?.readmeFacts.stableTag} onBack={() => setReviewing(undefined)} onCommit={(m) => commitEdited(reviewing, m)}
          message={editMessages[reviewing]} onMessage={(m) => setEditMessages((all) => ({ ...all, [reviewing]: m }))} />}
        {wc.sheets}
      </div>
    );
  }

  return (
    <div className="pv3" style={{ height: "100%" }}><div className="split">
      <div className="list" style={{ display: "flex", flexDirection: "column" }}>
        <div className="files-head">
          <div className="row-flex">
            <div className="toggle2">{([["changes", "Changes"], ["all", "All Files"]] as [Scope, string][]).map(([k, l]) => <button key={k} className={scope === k ? "on" : ""} onClick={() => setScope(k)}>{l}</button>)}</div>
            <label className="search" style={{ width: 220 }}><Ic name="search" className="" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter by name" /></label>
            <span className="spacer" />
            <span className="muted" style={{ fontSize: 11.5 }}>{chip === "server" && incoming?.loading ? "Asking WordPress.org…" : tree.data?.truncated ? "Showing the first 5,000 items" : flat ? `${rows.length} file${rows.length === 1 ? "" : "s"}` : "trunk, assets and the tag list"}</span>
          </div>
          <div className="row-flex">
            {([["changed", "Changed", counts.changed], ["unversioned", "Unversioned", counts.unversioned], ["conflicted", "Conflicted", counts.conflicted], ["missing", "Missing", counts.missing]] as [Chip, string, number][]).map(([k, l, n]) => (
              <button key={k} className={`chip ${chip === k ? "on" : ""}`} style={n === 0 && chip !== k ? { opacity: .55 } : undefined} onClick={() => setChip(chip === k ? "" : k)}>{l} <span className="n">{n}</span></button>
            ))}
            <button className={`chip ${chip === "server" ? "on" : ""}`} title="Asks WordPress.org what Update would bring (svn status --show-updates)"
              onClick={() => { if (!incoming?.changes && !incoming?.loading) checkServer(); setChip(chip === "server" ? "" : "server"); }}>
              New on server {incoming?.loading ? <span className="spinner" aria-label="Asking WordPress.org" /> : counts.server != null ? <span className="n">{counts.server}</span> : <span className="n">?</span>}</button>
          </div>
        </div>
        {wc.card && <div ref={wc.anchor} style={{ padding: "10px 18px" }}>{wc.card}</div>}
        {wc.problem && <div style={{ padding: "10px 18px 0" }}>{wc.problem}</div>}
        {wc.conflictCard && <div style={{ padding: "10px 18px 0" }}>{wc.conflictCard}</div>}
        <div style={{ flex: 1, overflow: "auto" }}>
          {tree.error ? <div className="pad"><div className="card problem"><p className="selectable">{tree.error}</p></div></div>
            : (chip === "server" && incoming?.loading) || (tree.loading && !tree.data) ? <div style={{ padding: "8px 8px 0" }}><WaitingRows count={4} /></div> : (
            <table className="table ftable">
              <thead><tr><th>Name</th><th>Here</th><th>On server</th><th className="opt">Revision</th><th className="opt">Size</th><th /></tr></thead>
              <tbody>
                {rows.map((e) => {
                  const local = statusOf.get(e.path);
                  const remote = serverOf.get(e.path);
                  const status = local ? (local.isConflict || local.isTreeConflict ? "conflicted" : local.status) : e.status ?? undefined;
                  const letter = status ? LETTER[status] ?? "M" : undefined;
                  return (
                    <tr key={e.path} className={current?.path === e.path ? "sel" : ""}
                      onContextMenu={(ev) => {
                        if (e.dir) return;
                        ev.preventDefault(); setSelected(e.path);
                        setRowMenu({ x: ev.clientX, y: ev.clientY, items: [
                          { text: "Edit", icon: "edit", shortcut: IS_MAC ? "⌘E" : "Ctrl+E", off: !canEdit(e) && "Images open in Finder", run: () => setEditing(e.path) },
                          { text: "Show Authors", icon: "authors", off: (!canEdit(e) && "Images have no lines to show") || (statusOf.get(e.path)?.status === "unversioned" && "Not in SVN yet"), run: () => setBlaming(e.path) },
                          "-",
                          { text: IS_MAC ? "Show in Finder" : "Show in Folder", icon: "folder", run: () => reveal(e.path) },
                          { text: "Copy Path", icon: "copy", run: () => { writeText(e.path).catch(() => {}); } },
                        ] });
                      }}
                      onClick={() => (e.dir && !flat ? toggle(e.path) : setSelected(e.path))}
                      onDoubleClick={() => { if (status === "conflicted") wc.resolve(); else if (!e.dir) reveal(e.path); }}>
                      <td className="name" style={{ paddingLeft: 10 + (flat ? 0 : e.depth * 18) }}>
                        <span className="tw">{e.dir && !flat ? (collapsed.has(e.path) ? "▸" : "▾") : ""}</span>
                        <Ic name={e.dir ? "folder" : IMAGE.test(e.name) ? "image" : "file"} className={`ficon ${e.dir ? "folder" : ""}`} />
                        <span style={status === "unversioned" ? { fontStyle: "italic" } : undefined}>{flat ? e.path : e.name}</span>
                        {e.dir && e.changesInside && <span className="cdot" title="Contains local changes" />}
                        {!flat && e.depth === 1 && e.path.startsWith("tags/") ? null : null}
                      </td>
                      <td>{letter && <span className={`st ${letter === "U" ? "U" : letter === "!" ? "C" : letter}`}><i>{letter}</i>{LABEL[status!] ?? status}</span>}</td>
                      <td>{remote && <span className="st S" title={remote.local ? "You changed this file too; Update merges the two and may report a conflict." : undefined}><i>↓</i>{LABEL[remote.status] ?? remote.status}{remote.local ? " · also here" : ""}</span>}</td>
                      <td className="num muted opt">{e.revision ? `r${e.revision}` : ""}</td>
                      <td className="num muted opt">{kb(e.size)}</td>
                      <td>{!e.dir && <div className="row-acts">
                        <button className="link" onClick={(ev) => { ev.stopPropagation(); reveal(e.path); }}>{IS_MAC ? "Reveal" : "Show"}</button>
                      </div>}</td>
                    </tr>
                  );
                })}
                {rows.length === 0 && <tr><td colSpan={6} className="muted" style={{ textAlign: "center", padding: 24 }}>{scope === "changes" && !chip ? "No local changes." : chip === "server" && incoming?.changes ? "Nothing new on WordPress.org: Update would bring nothing." : "Nothing matches."}</td></tr>}
              </tbody>
            </table>
          )}
          {health.data && product.type === "plugin" && <Lint readme={health.data.readme} facts={health.data.readmeFacts} assets={health.data.assets} behind={health.data.majorsBehind} current={health.data.currentWordpress} />}
        </div>
        <div className="wc-bar">
          <span className="muted ell">{product.workingCopyPath.replace(/^\/Users\/[^/]+/, "~")}{wc.state?.revision ? ` · r${wc.state.revision}` : ""} · {changes.length ? `${changes.length} local change${changes.length === 1 ? "" : "s"}` : "clean"}</span>
          <span className="acts">
            {busy ? <span className="muted" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span className="spinner" /> {busy}…</span> : <>
              <button className="btn sm" title="svn update: bring the working copy to the latest WordPress.org revision. Local changes are kept; collisions become conflicts." onClick={wc.update}>Update</button>
              <button className="btn sm" title="svn cleanup: release the lock an interrupted svn command left" onClick={wc.cleanUp}>Clean Up</button>
              <button className="btn sm" title="svn cleanup --vacuum-pristines: removes stored copies of file versions nothing uses any more. Your files don't change." onClick={wc.vacuum}>Free Up Disk Space</button>
              {product.type === "plugin" && <button className="btn sm" disabled={!changes.some((c) => c.path.startsWith("trunk/") && !c.isConflict)}
                title="Commit work in progress to trunk without releasing it. Sites keep getting the Stable tag." onClick={() => setCommitting(true)}>Commit to Trunk…</button>}
              <button className="btn sm danger" disabled={changes.length === 0} title={changes.length === 0 ? "There are no local changes" : "Discard local changes and match the server. Everything changed is backed up first."} onClick={wc.askRevert}>Revert All…</button>
            </>}
          </span>
        </div>
      </div>
      <div className="detail" style={{ padding: "16px 18px" }}>
        {current && !current.dir
          ? <FileDetail product={product} entry={current} status={statusOf.get(current.path)?.status} onReveal={() => reveal(current.path)} onEditFile={canEdit(current) ? () => setEditing(current.path) : undefined}
            onBlame={canEdit(current) && statusOf.get(current.path)?.status !== "unversioned" ? () => setBlaming(current.path) : undefined} />
          : <div className="blank"><p className="muted">Select a file to see its changes.</p></div>}
      </div>
      {wc.sheets}
      {rowMenu && <ContextMenu key={`${rowMenu.x},${rowMenu.y}`} request={rowMenu} onClose={() => setRowMenu(undefined)} />}
      {committing && (
        <CommitToTrunkSheet product={product} stable={health.data?.readmeFacts.stableTag ?? undefined}
          files={changes.filter((c) => c.path.startsWith("trunk/") && !c.isConflict && !c.isTreeConflict).map((c) => ({ path: c.path, status: c.status }))}
          onClose={() => setCommitting(false)} onEdit={onEdit} draft={trunkDraft} onDraft={setTrunkDraft}
          onDone={() => { setCommitting(false); setTrunkDraft({ message: "" }); wc.load(); onChanged(); }} />
      )}
    </div></div>
  );
}

function CommitToTrunkSheet({ product, stable, files, onClose, onDone, onEdit, draft, onDraft }: {
  product: Product; stable?: string; files: { path: string; status: string }[];
  onClose: () => void; onDone: () => void; onEdit?: () => void;
  /** The message and choice from last time the sheet was open (kept after Cancel). */
  draft: { message: string; chosen?: string[] }; onDraft: (draft: { message: string; chosen?: string[] }) => void;
}) {
  const [chosen, setChosenState] = useState<Set<string>>(() => new Set(draft.chosen ? files.map((f) => f.path).filter((p) => draft.chosen!.includes(p)) : files.map((f) => f.path)));
  const [message, setMessageState] = useState(draft.message);
  const setMessage = (m: string) => { setMessageState(m); onDraft({ message: m, chosen: [...chosen] }); };
  const setChosen = (update: (c: Set<string>) => Set<string>) => setChosenState((c) => { const n = update(c); onDraft({ message, chosen: [...n] }); return n; });
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<{ text: string; credentials: boolean }>();
  const [done, setDone] = useState<number>();
  const toggle = (path: string) => setChosen((c) => { const n = new Set(c); if (n.has(path)) n.delete(path); else n.add(path); return n; });
  const commit = async () => {
    setWorking(true); setError(undefined);
    try { setDone(await screenApi.commitToTrunk(product.id, [...chosen], message)); }
    catch (e) { setError({ text: errorText(e), credentials: needsCredentials(e) }); }
    finally { setWorking(false); }
  };
  if (done != null) {
    return (
      <div className="scrim" onClick={onDone}><div className="card sheet" onClick={(e) => e.stopPropagation()}>
        <h3>Committed r{done} to trunk</h3>
        <p className="muted">Nothing was released: sites keep getting {stable ?? "the Stable tag"}.</p>
        <div className="actions"><button className="btn blue" onClick={onDone}>Done</button></div>
      </div></div>
    );
  }
  return (
    <div className="scrim" onClick={() => !working && onClose()}>
      <div className="card sheet" style={{ width: 560 }} onClick={(e) => e.stopPropagation()}>
        <h3>Commit to trunk without releasing</h3>
        <p className="muted">The chosen files go to trunk on WordPress.org. Sites keep getting {stable ? `the Stable tag ${stable}` : "the Stable tag"} until you release a new version.</p>
        <div className="files-list" style={{ margin: "12px 0", maxHeight: 220, overflow: "auto" }}>
          {files.map((f) => (
            <label key={f.path} className="f" style={{ cursor: "default" }}>
              <input type="checkbox" checked={chosen.has(f.path)} onChange={() => toggle(f.path)} />
              <span className={`st ${LETTER[f.status] === "U" ? "U" : LETTER[f.status] ?? "M"}`}><i>{LETTER[f.status] ?? "M"}</i></span>
              <span className="ell">{f.path}</span><span className="ln muted">{LABEL[f.status] ?? f.status}</span>
            </label>
          ))}
        </div>
        <textarea className="field" rows={3} style={{ width: "100%", resize: "vertical" }} placeholder="Commit message, e.g. Work in progress: booking holds" value={message} onChange={(e) => setMessage(e.target.value)} />
        {error && <p className="selectable" style={{ color: "var(--red)", marginTop: 8 }}>{error.text}{error.credentials && onEdit && <> <button className="link" onClick={onEdit}>Save the SVN password…</button></>}</p>}
        <div className="actions">
          <button className="btn" disabled={working} onClick={onClose}>Cancel</button>
          <button className="btn blue" disabled={working || chosen.size === 0 || !message.trim()} onClick={commit}>{working ? "Committing…" : `Commit ${chosen.size} File${chosen.size === 1 ? "" : "s"}`}</button>
        </div>
      </div>
    </div>
  );
}

function FileDetail({ product, entry, status, onReveal, onEditFile, onBlame }: { product: Product; entry: TreeEntry; status?: string; onReveal: () => void; onEditFile?: () => void; onBlame?: () => void }) {
  const isImage = IMAGE.test(entry.name);
  const [split, setSplit] = useState(false);
  const diff = useAsync(() => (status && !isImage && status !== "unversioned" ? screenApi.fileDiff(product.id, entry.path) : Promise.resolve("")), `${product.id}:${entry.path}:${status ?? ""}`);
  const file = useMemo(() => parseDiff(diff.data ?? "")[0], [diff.data]);
  const letter = status ? LETTER[status] ?? "M" : undefined;
  return (
    <>
      <div className="row-flex">
        {letter && <span className={`st ${letter === "U" ? "U" : letter}`}><i>{letter}</i></span>}
        <b className="mono ell" style={{ fontSize: 12 }}>{entry.path}</b><span className="spacer" />
        {!isImage && file && <div className="toggle2"><button className={!split ? "on" : ""} onClick={() => setSplit(false)}>Inline</button><button className={split ? "on" : ""} onClick={() => setSplit(true)}>Split</button></div>}
      </div>
      <div className="muted" style={{ fontSize: 11.5, marginTop: 3 }}>{entry.revision ? `Last changed in r${entry.revision}` : status === "unversioned" ? "Not in SVN yet" : ""}{entry.size != null ? ` · ${kb(entry.size)}` : ""}</div>
      {isImage ? <ImageCompare product={product} path={entry.path} changed={!!status && status !== "unversioned" && status !== "added"} />
        : !status ? <p className="muted" style={{ marginTop: 12 }}>No local changes.</p>
        : status === "unversioned" ? <p className="muted" style={{ marginTop: 12 }}>A new file that isn't in SVN yet. A release adds it if it's part of the package.</p>
        : diff.loading && !diff.data ? <p className="muted" style={{ marginTop: 12 }}><span className="spinner" /> Reading the change…</p>
        : diff.error ? <p className="selectable" style={{ color: "var(--red)", marginTop: 12 }}>{diff.error}</p>
        : file ? <DiffView file={file} split={split} title={entry.path} /> : <p className="muted" style={{ marginTop: 12 }}>No text changes to show.</p>}
      <div className="d-acts"><button className="btn sm" onClick={onReveal}>{IS_MAC ? "Show in Finder" : "Show in Folder"}</button>
        {onBlame && <button className="btn sm" title="Who changed each line, and in which commit (svn blame)" onClick={onBlame}>Show Authors</button>}
        {onEditFile && <button className="btn sm blue" title={`Edit this file (${IS_MAC ? "⌘E" : "Ctrl+E"})`} onClick={onEditFile}>Edit</button>}</div>
    </>
  );
}

type Mode = "2-up" | "swipe" | "onion";

function ImageCompare({ product, path, changed }: { product: Product; path: string; changed: boolean }) {
  const now = useAsync(() => screenApi.fileImage(product.id, path, false), `${product.id}:${path}:now`);
  const before = useAsync(() => (changed ? screenApi.fileImage(product.id, path, true) : Promise.resolve(null)), `${product.id}:${path}:base:${changed}`);
  const [mode, setMode] = useState<Mode>("swipe");
  const [cut, setCut] = useState(50);
  useEffect(() => setCut(50), [path]);
  if (now.loading && !now.data) return <Skel w="100%" h={120} mt={12} />;
  if (!now.data) return <p className="muted" style={{ marginTop: 12 }}>This image can't be shown.</p>;
  if (!changed || !before.data) {
    return <div className="twoup" style={{ gridTemplateColumns: "1fr", marginTop: 10 }}><figure><div className="imgbox" style={{ aspectRatio: "auto" }}><img src={now.data} alt="" /></div><figcaption><span>Working copy</span></figcaption></figure></div>;
  }
  return (
    <>
      <div className="img-modes toggle2" style={{ width: "max-content" }}>{(["2-up", "swipe", "onion"] as Mode[]).map((m) => <button key={m} className={mode === m ? "on" : ""} onClick={() => setMode(m)}>{m === "2-up" ? "2-up" : m === "swipe" ? "Swipe" : "Onion Skin"}</button>)}</div>
      {mode === "2-up" ? (
        <div className="twoup">
          <figure><div className="imgbox"><img src={before.data} alt="Before" /></div><figcaption><span>Last updated</span></figcaption></figure>
          <figure><div className="imgbox"><img src={now.data} alt="Now" /></div><figcaption><span>Working copy</span></figcaption></figure>
        </div>
      ) : (
        <>
          <div className={`imgcmp ${mode === "onion" ? "onion" : ""}`} style={{ ["--cut" as string]: `${cut}%`, ["--op" as string]: cut / 100 }}>
            <img src={before.data} alt="Before" /><img className="top" src={now.data} alt="Now" /><div className="handle" />
          </div>
          <input type="range" min={0} max={100} value={cut} onChange={(e) => setCut(+e.target.value)} aria-label={mode === "onion" ? "Opacity" : "Position"} />
          <div className="row-flex muted" style={{ fontSize: 11 }}><span>Last updated</span><span className="spacer" /><span>Working copy</span></div>
        </>
      )}
    </>
  );
}

function Lint({ readme, facts, assets, behind, current }: { readme: ValidationResult[]; facts: { tested?: string | null; stableTag?: string | null; shortDescriptionLength?: number | null; tags: number; bytes?: number | null }; assets: ValidationResult[]; behind?: number | null; current?: string | null }) {
  const row = (ok: "ok" | "warn" | "bad", text: string, key: string) => (
    <div className="ck" key={key}><Ic name={ok === "ok" ? "check" : "warn"} className={`i ${ok === "ok" ? "ok-i" : ok === "bad" ? "bad-i" : "warn-i"}`} /><span>{text}</span></div>
  );
  const problems = (list: ValidationResult[]) => list.filter((r) => r.status === "warning" || r.status === "failed");
  return (
    <div className="lint">
      <div className="card checks"><b>readme.txt</b>
        <div style={{ marginTop: 6 }} />
        {facts.tested && row(behind != null && behind >= 3 ? "bad" : behind != null && behind >= 2 ? "warn" : "ok", `Tested up to ${facts.tested}${current ? ` · WordPress ${current.split(".").slice(0, 2).join(".")} is current` : ""}`, "tested")}
        {facts.stableTag && row("ok", `Stable tag ${facts.stableTag}`, "stable")}
        {facts.shortDescriptionLength != null && row(facts.shortDescriptionLength > 150 ? "warn" : "ok", `Short description ${facts.shortDescriptionLength} of 150 characters`, "short")}
        {row(facts.tags > 5 ? "warn" : "ok", `${facts.tags} of 5 tags${facts.bytes != null ? ` · ${kb(facts.bytes)} of 10 KB` : ""}`, "tags")}
        {problems(readme).map((r, i) => row(r.status === "failed" ? "bad" : "warn", r.message, `r${i}`))}
      </div>
      <div className="card checks"><b>Directory assets</b>
        <div style={{ marginTop: 6 }} />
        {assets.length === 0 ? row("ok", "No /assets folder in the working copy", "none")
          : problems(assets).length === 0 ? row("ok", "Banners, icons and screenshots look right", "ok")
          : problems(assets).map((r, i) => row(r.status === "failed" ? "bad" : "warn", r.message, `a${i}`))}
        {assets.length > 0 && row("ok", "WordPress.org's image cache can take up to 6 hours to show new images", "cdn")}
      </div>
    </div>
  );
}
