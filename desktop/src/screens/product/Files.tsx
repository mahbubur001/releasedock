// The product's Files tab (design-preview/product-screen-v3.html): the working copy as a tree or as its changes, with
// filters, what's new on the server, a diff or image compare for the selected file, readme and asset checks, and the
// working-copy actions. Actions run through `useWorkingCopy`, so confirmations, backups and conflicts work as before.
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { ago } from "../format";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { api, errorText, IncomingChange, loginEvents, needsCredentials, Product, productTabs, screenApi, svnKind, TreeEntry, ValidationResult } from "../../api";
import { useWorkingCopy } from "../ProductTabs";
import { WaitingRows } from "../../components/OperationCard";
import { ContextMenu, ContextMenuRequest, MenuSpec } from "../../components/ContextMenu";
import { MenuIcon } from "../../components/menuIcons";
import { ReviewSheet } from "./EditReview";
import { BlameView } from "./BlameView";

// The editor (CodeMirror and its languages) loads when a file is first opened for editing.
const FileEditor = lazy(() => import("./FileEditor"));
import { DiffView, parseDiff, WhitespaceToggle, WrapToggle } from "./DiffView";
import { FileHistory } from "./FileHistory";
import { Blank, Ic, Skel, useAsync } from "./shared";
import { backdropClose, PaneSplitter, useColumnWidths, useRememberedSize } from "../../components/Resize";

type Scope = "changes" | "all";
type Chip = "" | "changed" | "unversioned" | "conflicted" | "missing" | "server";

const LETTER: Record<string, string> = { modified: "M", added: "A", deleted: "D", replaced: "R", unversioned: "U", missing: "!", conflicted: "C", obstructed: "!", incomplete: "!" };
const LABEL: Record<string, string> = { modified: "Modified", added: "Added", deleted: "Deleted", replaced: "Replaced", unversioned: "Unversioned", missing: "Missing", conflicted: "Conflict", obstructed: "Obstructed", ignored: "Ignored" };
const IMAGE = /\.(png|jpe?g|gif|svg|webp)$/i;
const IS_MAC = /Mac/.test(navigator.platform || navigator.userAgent);
const TRASH = /Win/.test(navigator.platform || navigator.userAgent) ? "Recycle Bin" : "Trash";
const CHANGED = ["modified", "added", "deleted", "replaced"];
/** Where a work-in-progress commit may go (docs/research/SELECTIVE_COMMIT_RESEARCH.md §5.4). */
const COMMIT_AREAS = ["trunk/", "assets/"];

/** The repository URL of a working-copy path (spaces and the like escaped). */
const svnUrl = (repository: string, path: string) => `${repository.replace(/\/+$/, "")}/${path.split("/").map(encodeURIComponent).join("/")}`;

function readJson<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
}
function writeJson(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* not remembered, still works */ }
}
/** The commit message and ticked changes, kept per product across Cancel, failures and restarts. */
interface CommitDraft { message: string; checked: string[] }
const draftKey = (id: string) => `rd.commitDraft.${id}`;
interface RecentMessage { text: string; at: number }
const recentKey = (id: string) => `rd.recentMessages.${id}`;
function rememberMessage(id: string, text: string) {
  const old = readJson<RecentMessage[]>(recentKey(id), []);
  writeJson(recentKey(id), [{ text, at: Date.now() }, ...old.filter((m) => m.text !== text)].slice(0, 10));
}
const items = (n: number) => `${n} ${n === 1 ? "Item" : "Items"}`;

/** A checkbox for a group of changes: ticked, empty or mixed (some ticked). */
function TriBox({ paths, checked, onToggle, label }: { paths: string[]; checked: Set<string>; onToggle: (paths: string[]) => void; label: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const n = paths.filter((p) => checked.has(p)).length;
  useEffect(() => { if (ref.current) ref.current.indeterminate = n > 0 && n < paths.length; });
  return <input ref={ref} type="checkbox" className="ck" aria-label={label} checked={paths.length > 0 && n === paths.length} disabled={paths.length === 0}
    onClick={(e) => e.stopPropagation()} onChange={() => onToggle(paths)} />;
}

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
  /** The file whose diff is open full size (double-click or Return). */
  const [viewing, setViewing] = useState<string>();
  const diffSheetSize = useRememberedSize("diff");
  /** The file shown with Show History. */
  const [history, setHistory] = useState<string>();
  const [rowMenu, setRowMenu] = useState<ContextMenuRequest>();
  const [incoming, setIncoming] = useState<{ loading?: boolean; changes?: IncomingChange[]; error?: string }>();
  const [chip, setChip] = useState<Chip>("");
  const cols = useColumnWidths("files", 7);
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
  const [draft, setDraftState] = useState<CommitDraft>(() => readJson(draftKey(product.id), { message: "", checked: [] }));
  const setDraft = (next: CommitDraft) => { setDraftState(next); writeJson(draftKey(product.id), next); };
  /** The changes in the open Commit and Revert sheets. */
  const [committing, setCommitting] = useState<string[]>();
  const [reverting, setReverting] = useState<string[]>();
  const [deleting, setDeleting] = useState<string>();
  const [trashing, setTrashing] = useState<string>();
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
      loginEvents.ok(product.id);
      setEditMessages((m) => { const next = { ...m }; delete next[path]; return next; });
      wc.setOp({ state: "done", title: `Committed r${revision} to trunk`, command: message, startedAt, endedAt: Date.now(),
        detail: `Sites keep getting ${stable ?? "the Stable tag"} until you release a new version.`,
        actions: onNewRelease ? <button className="btn sm" onClick={onNewRelease}>Release as New Version…</button> : undefined });
    } catch (e) {
      if (needsCredentials(e)) loginEvents.failed(product.id);
      wc.setOp({ state: "failed", title: `Couldn't commit ${path}`, detail: errorText(e), startedAt, endedAt: Date.now(),
        actions: needsCredentials(e) && onEdit ? <button className="btn sm" onClick={onEdit}>Save the SVN password…</button> : <button className="btn sm" onClick={() => setEditing(path)}>Open Again</button> });
    }
    wc.load(); onChanged();
  }
  const canEdit = (e?: TreeEntry) => !!e && !e.dir && !IMAGE.test(e.name);
  /** Delete (assets/, committed at once) or Move to Trash (not in SVN) (design-preview/files-delete-and-wrap.html, A). */
  const deleteItems = (e: TreeEntry): MenuSpec[] => {
    const status = statusOf.get(e.path)?.status ?? e.status ?? undefined;
    const onDisk = entries.some((x) => x.path === e.path);
    if (onDisk && (status === "unversioned" || status === "ignored" || (!status && !e.revision))) {
      return ["-", { text: `Move to ${TRASH}…`, icon: "remove", danger: true, run: () => setTrashing(e.path) }];
    }
    const asset = product.type === "plugin" && e.path.startsWith("assets/");
    const off = product.type !== "plugin" || e.path.startsWith("tags/") ? "Released versions don't change."
      : !asset ? "Remove it from your package: New Release removes it from trunk."
      : !onDisk ? "It isn't in the working copy yet. Update first."
      : status ? "Revert or commit its changes first."
      : false;
    return ["-", { text: asset ? "Delete from WordPress.org…" : "Delete…", icon: "remove", danger: true, off, run: () => setDeleting(e.path) }];
  };
  /** Resolves one conflicted file from its menu; the core backs up both sides first. */
  async function resolveOne(path: string, keeping: "mine" | "server") {
    const startedAt = Date.now();
    try {
      const result = await productTabs.resolve(product.id, [path], keeping);
      wc.setOp({ state: "done", title: keeping === "mine" ? `Kept your ${path}` : `Took WordPress.org's ${path}`, detail: "The conflict is resolved; both versions were backed up first.", startedAt, endedAt: Date.now(),
        actions: result.backup ? <button className="btn sm" onClick={() => api.reveal(result.backup!).catch(() => {})}>{IS_MAC ? "Show Backup in Finder" : "Show Backup"}</button> : undefined });
    } catch (e) {
      wc.setOp({ state: "failed", title: `Couldn't resolve ${path}`, detail: errorText(e), startedAt, endedAt: Date.now() });
    }
    wc.load(); onChanged();
  }
  async function trash(path: string) {
    setTrashing(undefined);
    const startedAt = Date.now();
    try {
      await screenApi.trashFile(product.id, path);
      // svn ignores files like .DS_Store, so the change list (the tree's reload key) stays the same.
      tree.reload();
      wc.setOp({ state: "done", title: `${path.split("/").pop()} moved to the ${TRASH}`, detail: "Nothing changed on WordPress.org.", startedAt, endedAt: Date.now() });
    } catch (e) {
      wc.setOp({ state: "failed", title: `Couldn't move ${path} to the ${TRASH}`, detail: errorText(e), startedAt, endedAt: Date.now() });
    }
    wc.load(); onChanged();
  }
  // Changes view: tick changes, then Commit or Revert them (design-preview/selective-commit.html).
  const stableTag = health.data?.readmeFacts.stableTag ?? undefined;
  const shipsTrunk = !!health.data && (!stableTag || stableTag.toLowerCase() === "trunk");
  /** Why a change can't be ticked for a commit, or false. The core checks the same and more. */
  const whyNot = (path: string): string | false => {
    const c = statusOf.get(path);
    if (product.type !== "plugin") return "Theme changes are released as a new version.";
    if (!c) return "New on WordPress.org: Update brings it.";
    if (c.isConflict || c.isTreeConflict) return "It has a conflict: resolve it first.";
    if (path.startsWith("tags/")) return "Released versions don't change.";
    if (!COMMIT_AREAS.some((a) => path.startsWith(a))) return "Only trunk/ and assets/ changes can be committed here.";
    if (c.status === "ignored") return "Ignored by SVN.";
    if (c.status === "obstructed" || c.status === "incomplete") return "Clean Up the working copy first.";
    if (path.startsWith("trunk/") && shipsTrunk) return "The Stable tag is trunk: committing would release it. Use New Release.";
    return false;
  };
  const commitView = scope === "changes";
  const committable = changes.map((c) => c.path.replace(/\\/g, "/")).filter((p) => !whyNot(p));
  const checked = new Set(draft.checked.filter((p) => committable.includes(p)));
  const toggleChecked = (paths: string[]) => {
    const open = paths.filter((p) => !whyNot(p));
    const all = open.length > 0 && open.every((p) => checked.has(p));
    const next = new Set(checked);
    open.forEach((p) => (all ? next.delete(p) : next.add(p)));
    setDraft({ ...draft, checked: [...next] });
  };
  type Line = { kind: "group" | "folder"; key: string; label: string; paths: string[]; indent: number } | { kind: "row"; e: TreeEntry; label?: string; indent: number };
  // In plain Changes (no chip or filter), changes are grouped by trunk/ and assets/, then by folder.
  const grouped = commitView && !chip && !q;
  const lines: Line[] = useMemo(() => {
    if (!grouped) return rows.map((e) => ({ kind: "row" as const, e, indent: 0 }));
    const out: Line[] = [];
    let area: string | undefined, folder = "";
    // trunk, assets, tags first, as in the All Files tree.
    const rank = (path: string) => { const i = ["trunk/", "assets/", "tags/"].findIndex((a) => path.startsWith(a)); return i < 0 ? 3 : i; };
    for (const e of [...rows].sort((a, b) => rank(a.path) - rank(b.path) || a.path.localeCompare(b.path))) {
      const parts = e.path.split("/");
      const a = parts.length > 1 ? parts[0] : "";
      const f = parts.slice(1, -1).join("/");
      if (a !== area) {
        area = a; folder = "";
        out.push({ kind: "group", key: `g:${a}`, label: a ? `${a}/` : "Working copy", paths: rows.filter((r) => (a ? r.path.startsWith(`${a}/`) : !r.path.includes("/"))).map((r) => r.path), indent: 0 });
      }
      if (f && f !== folder) {
        out.push({ kind: "folder", key: `f:${a}/${f}`, label: `${f}/`, paths: rows.filter((r) => r.path.startsWith(`${a}/${f}/`) && r.path.split("/").length === parts.length).map((r) => r.path), indent: 1 });
      }
      folder = f;
      out.push({ kind: "row", e, label: parts[parts.length - 1], indent: f ? 2 : a ? 1 : 0 });
    }
    return out;
  }, [rows, grouped]);
  // Space ticks the focused change and ⌘A ticks every change, in the Changes view.
  useEffect(() => {
    if (!commitView || editing || viewing || committing || reverting) return;
    const onKey = (ev: KeyboardEvent) => {
      const typing = ev.target instanceof HTMLElement && ev.target.closest("input, textarea, select, [contenteditable]");
      if (typing) return;
      if (ev.key === " " && current && !whyNot(current.path)) { ev.preventDefault(); toggleChecked([current.path]); }
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "a") { ev.preventDefault(); setDraft({ ...draft, checked: committable }); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  // j/k or ↑/↓ move through the rows, ← / → fold and open folders, Return opens the file's diff (or a folder).
  useEffect(() => {
    if (editing || blaming || history || viewing || committing || reverting || deleting || trashing || rowMenu) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      if (ev.target instanceof HTMLElement && ev.target.closest("input, textarea, select, [contenteditable], .scrim")) return;
      const order = lines.flatMap((l) => (l.kind === "row" ? [l.e] : []));
      const at = order.findIndex((e) => e.path === current?.path);
      const step = ev.key === "j" || ev.key === "ArrowDown" ? 1 : ev.key === "k" || ev.key === "ArrowUp" ? -1 : 0;
      if (step) {
        const next = order[Math.min(order.length - 1, Math.max(0, at < 0 ? 0 : at + step))];
        if (!next) return;
        ev.preventDefault();
        setSelected(next.path);
        document.querySelector(`tr[data-path="${CSS.escape(next.path)}"]`)?.scrollIntoView({ block: "nearest" });
        return;
      }
      if (!current) return;
      if (current.dir && !flat && (ev.key === "ArrowLeft" || ev.key === "ArrowRight")) {
        if (collapsed.has(current.path) === (ev.key === "ArrowRight")) { ev.preventDefault(); toggle(current.path); }
        return;
      }
      if (ev.key === "Enter") {
        ev.preventDefault();
        if (current.dir && !flat) toggle(current.path); else if (!current.dir) setViewing(current.path);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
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

  if (history) {
    return (
      <div className="pv3" style={{ height: "100%", overflow: "auto" }}>
        <div className="pad"><FileHistory product={product} path={history} onClose={() => setHistory(undefined)} /></div>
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
            <table ref={cols.ref} className={`table ftable${cols.sized ? " sized" : ""}`} style={cols.tableStyle}>
              <thead><tr>{["Name", "Here", "On server", "Revision", "Size", "Modified"].map((h, i) => <th key={h} className={i > 2 ? "opt" : undefined} style={cols.width(i)}>
                {i === 0 && commitView && <TriBox paths={rows.map((r) => r.path).filter((p) => !whyNot(p))} checked={checked} onToggle={toggleChecked} label="Select all changes" />}{h}{cols.grip(i)}</th>)}<th /></tr></thead>
              <tbody>
                {lines.map((line) => {
                  if (line.kind !== "row") {
                    const open = line.paths.filter((p) => !whyNot(p));
                    return (
                      <tr key={line.key} className={line.kind === "group" ? "grp" : "fold"}>
                        <td colSpan={7} style={{ paddingLeft: 10 + line.indent * 18 }}>
                          <span className="name-in"><TriBox paths={open} checked={checked} onToggle={toggleChecked} label={`Select ${line.label}`} />
                            {line.kind === "folder" && <Ic name="folder" className="ficon folder" />}{line.label}
                            {line.kind === "group" && <small className="muted">{line.paths.length} change{line.paths.length === 1 ? "" : "s"}</small>}</span>
                        </td>
                      </tr>
                    );
                  }
                  const e = line.e;
                  const why = commitView ? whyNot(e.path) : false;
                  const local = statusOf.get(e.path);
                  const remote = serverOf.get(e.path);
                  const status = local ? (local.isConflict || local.isTreeConflict ? "conflicted" : local.status) : e.status ?? undefined;
                  const letter = status ? LETTER[status] ?? "M" : undefined;
                  return (
                    <tr key={e.path} data-path={e.path} className={current?.path === e.path ? "sel" : ""}
                      onContextMenu={(ev) => {
                        if (e.dir) return;
                        ev.preventDefault(); setSelected(e.path);
                        setRowMenu({ x: ev.clientX, y: ev.clientY, items: [
                          { text: "Edit", icon: "edit", shortcut: IS_MAC ? "⌘E" : "Ctrl+E", off: !canEdit(e) && "Images open in Finder", run: () => setEditing(e.path) },
                          { text: "Show Authors", icon: "authors", off: (!canEdit(e) && "Images have no lines to show") || (statusOf.get(e.path)?.status === "unversioned" && "Not in SVN yet"), run: () => setBlaming(e.path) },
                          { text: "Show History", icon: "history", off: (status === "unversioned" || status === "added") && "Not in SVN yet", run: () => setHistory(e.path) },
                          ...(status === "conflicted" ? [{ text: "Resolve Conflict", icon: "compare", items: [
                            { text: "Keep Mine", run: () => resolveOne(e.path, "mine") },
                            { text: "Use WordPress.org's", run: () => resolveOne(e.path, "server") },
                          ] } as MenuSpec] : []),
                          "-",
                          { text: IS_MAC ? "Show in Finder" : "Show in Folder", icon: "folder", run: () => reveal(e.path) },
                          { text: "Copy Path", icon: "copy", run: () => { writeText(e.path).catch(() => {}); } },
                          { text: "Copy SVN URL", icon: "web", run: () => { writeText(svnUrl(product.svnRepositoryURL, e.path)).catch(() => {}); } },
                          "-",
                          { text: "Commit…", icon: "commit", off: whyNot(e.path), run: () => setCommitting([e.path]) },
                          { text: "Revert…", icon: "revert", off: !statusOf.has(e.path) && "No local changes", run: () => setReverting([e.path]) },
                          ...deleteItems(e),
                        ] });
                      }}
                      onClick={() => (e.dir && !flat ? toggle(e.path) : setSelected(e.path))}
                      onDoubleClick={() => { if (e.dir) return; if (status === "conflicted") wc.resolve(); else if (status || remote) setViewing(e.path); else reveal(e.path); }}>
                      <td className="name" style={{ paddingLeft: 10 + (flat ? line.indent * 18 : e.depth * 18) }} title={why || undefined}>
                        {commitView && <input type="checkbox" className="ck" aria-label={`Select ${e.path}`} checked={checked.has(e.path)} disabled={!!why}
                          onClick={(ev) => ev.stopPropagation()} onChange={() => toggleChecked([e.path])} />}
                        <span className={`tw ${collapsed.has(e.path) ? "" : "open"}`}>{e.dir && !flat && <svg viewBox="0 0 10 10" width="9" height="9" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M3.5 2 6.5 5l-3 3" /></svg>}</span>
                        <Ic name={e.dir ? "folder" : IMAGE.test(e.name) ? "image" : "file"} className={`ficon ${e.dir ? "folder" : ""}`} />
                        <span className={why ? "off" : undefined} style={status === "unversioned" ? { fontStyle: "italic" } : undefined}>{line.label ?? (flat ? e.path : e.name)}</span>
                        {commitView && e.dir && status === "unversioned" && (() => { const n = entries.filter((x) => !x.dir && x.path.startsWith(`${e.path}/`)).length; return <small className="muted">{n} file{n === 1 ? "" : "s"}, committed together</small>; })()}
                        {commitView && status === "conflicted" && <button className="link" onClick={(ev) => { ev.stopPropagation(); wc.resolve(); }}>Resolve…</button>}
                        {e.dir && e.changesInside && <span className="cdot" title="Contains local changes" />}
                        {!flat && e.depth === 1 && e.path.startsWith("tags/") ? null : null}
                      </td>
                      <td>{letter && <span className={`st ${letter === "U" ? "U" : letter === "!" ? "C" : letter}`}><i>{letter}</i>{LABEL[status!] ?? status}</span>}</td>
                      <td>{remote && <span className="st S" title={remote.local ? "You changed this file too; Update merges the two and may report a conflict." : undefined}><i>↓</i>{LABEL[remote.status] ?? remote.status}{remote.local ? " · also here" : ""}</span>}</td>
                      <td className="num muted opt">{e.revision ? `r${e.revision}` : ""}</td>
                      <td className="num muted opt">{kb(e.size)}</td>
                      <td className="muted opt" title={e.modified ? new Date(e.modified).toLocaleString() : undefined}>{e.modified ? ago(e.modified) : ""}</td>
                      <td>{!e.dir && <div className="row-acts">
                        <button className="link" onClick={(ev) => { ev.stopPropagation(); reveal(e.path); }}>{IS_MAC ? "Reveal" : "Show"}</button>
                      </div>}</td>
                    </tr>
                  );
                })}
                {rows.length === 0 && <tr><td colSpan={7} className="muted" style={{ textAlign: "center", padding: 24 }}>{scope === "changes" && !chip ? "No local changes." : chip === "server" && incoming?.changes ? "Nothing new on WordPress.org: Update would bring nothing." : "Nothing matches."}</td></tr>}
              </tbody>
            </table>
          )}
          {health.data && product.type === "plugin" && <Lint readme={health.data.readme} facts={health.data.readmeFacts} assets={health.data.assets} behind={health.data.majorsBehind} current={health.data.currentWordpress} />}
        </div>
        {commitView && checked.size > 0 && !busy ? (
        <div className="wc-bar selbar">
          <b>{checked.size} of {committable.length} selected</b>
          {checked.size < committable.length && <button className="link" onClick={() => setDraft({ ...draft, checked: committable })}>Select All</button>}
          <button className="link" onClick={() => setDraft({ ...draft, checked: [] })}>Clear</button>
          <span className="acts">
            <button className="btn sm danger" onClick={() => setReverting([...checked])}><MenuIcon name="revert" />Revert {items(checked.size)}…</button>
            <button className="btn sm blue" onClick={() => setCommitting([...checked])}><MenuIcon name="commit" />Commit {items(checked.size)}…</button>
          </span>
        </div>
        ) : (
        <div className="wc-bar">
          <span className="muted ell">{product.workingCopyPath.replace(/^\/Users\/[^/]+/, "~")}{wc.state?.revision ? ` · r${wc.state.revision}` : ""} · {changes.length ? `${changes.length} local change${changes.length === 1 ? "" : "s"}` : "clean"}</span>
          <span className="acts">
            {busy ? <span className="muted" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span className="spinner" /> {busy}…</span> : <>
              <button className="btn sm" title="svn update: bring the working copy to the latest WordPress.org revision. Local changes are kept; collisions become conflicts." onClick={wc.update}><MenuIcon name="update" />Update</button>
              <button className="btn sm" title="svn cleanup: release the lock an interrupted svn command left" onClick={wc.cleanUp}><MenuIcon name="cleanUp" />Clean Up</button>
              <button className="btn sm" title="svn cleanup --vacuum-pristines: removes stored copies of file versions nothing uses any more. Your files don't change." onClick={wc.vacuum}><MenuIcon name="disk" />Free Up Disk Space</button>
              {product.type === "plugin" && <button className="btn sm" disabled={committable.length === 0}
                title={committable.length === 0 ? "No changes in trunk/ or assets/ can be committed" : "Tick the changes to commit in the Changes view. Nothing is released: sites keep getting the Stable tag."}
                onClick={() => setScope("changes")}><MenuIcon name="commit" />Commit…</button>}
              <button className="btn sm danger" disabled={changes.length === 0} title={changes.length === 0 ? "There are no local changes" : "Discard local changes and match the server. Everything changed is backed up first."} onClick={wc.askRevert}><MenuIcon name="revert" />Revert All…</button>
            </>}
          </span>
        </div>
        )}
      </div>
      <PaneSplitter id="files" />
      <div className="detail" style={{ padding: "16px 18px" }}>
        {current && !current.dir
          ? <FileDetail product={product} entry={current} status={statusOf.get(current.path)?.status} incoming={serverOf.get(current.path)?.status} onExpand={() => setViewing(current.path)}
            onHistory={statusOf.get(current.path)?.status === "unversioned" || statusOf.get(current.path)?.status === "added" ? undefined : () => setHistory(current.path)} onReveal={() => reveal(current.path)} onEditFile={canEdit(current) ? () => setEditing(current.path) : undefined}
            onBlame={canEdit(current) && statusOf.get(current.path)?.status !== "unversioned" ? () => setBlaming(current.path) : undefined} />
          : <div className="blank"><p className="muted">Select a file to see its changes.</p></div>}
      </div>
      {wc.sheets}
      {rowMenu && <ContextMenu key={`${rowMenu.x},${rowMenu.y}`} request={rowMenu} onClose={() => setRowMenu(undefined)} />}
      {viewing && (() => {
        const e = entries.find((x) => x.path === viewing) ?? rows.find((x) => x.path === viewing);
        return e ? (
          <div className="scrim" style={{ paddingTop: 16, alignItems: "stretch" }} {...backdropClose(() => setViewing(undefined))} onKeyDown={(ev) => { if (ev.key === "Escape") setViewing(undefined); }}>
            <div className="rv diff-sheet resizable" role="dialog" aria-label={`Changes to ${e.path}`} tabIndex={-1} ref={(el) => { el?.focus(); diffSheetSize(el); }} onClick={(ev) => ev.stopPropagation()}>
              <div className="rv-body pv3">
                <FileDetail product={product} entry={e} status={statusOf.get(e.path)?.status} incoming={serverOf.get(e.path)?.status} onReveal={() => reveal(e.path)}
                  onHistory={() => { setViewing(undefined); setHistory(e.path); }} onClose={() => setViewing(undefined)} />
              </div>
            </div>
          </div>
        ) : null;
      })()}
      {deleting && (
        <DeleteAssetSheet product={product} path={deleting} onClose={() => setDeleting(undefined)} onEdit={onEdit}
          onDone={(revision) => {
            setDeleting(undefined); setSelected(undefined);
            wc.setOp({ state: "done", title: `Deleted ${deleting} in r${revision}`, detail: "WordPress.org no longer has it in assets/. No new version was released.", startedAt: Date.now(), endedAt: Date.now() });
            wc.load(); onChanged();
          }} />
      )}
      {trashing && (
        <div className="scrim" onClick={() => setTrashing(undefined)}>
          <div className="card sheet" style={{ width: 460 }} onClick={(ev) => ev.stopPropagation()}>
            <h3>Move {trashing.split("/").pop()} to the {TRASH}?</h3>
            <p className="muted">It isn't in SVN, so nothing changes on WordPress.org. You can put it back from the {TRASH}.</p>
            <div className="files-list" style={{ margin: "12px 0" }}><div className="f"><span className="st U"><i>U</i></span><span className="ell">{trashing}</span></div></div>
            <div className="actions">
              <button className="btn" onClick={() => setTrashing(undefined)}>Cancel</button>
              <button className="btn danger" onClick={() => trash(trashing)}>Move to {TRASH}</button>
            </div>
          </div>
        </div>
      )}
      {committing && (
        <CommitSheet product={product} stable={stableTag} paths={committing} statusOf={statusOf} message={draft.message} onMessage={(message) => setDraft({ ...draft, message })} onEdit={onEdit}
          left={changes.length - committing.length}
          forgotten={committable.filter((p) => !committing.includes(p) && statusOf.get(p)?.status === "unversioned" && p.startsWith("trunk/"))}
          onClose={() => setCommitting(undefined)}
          onDone={(revision, message) => {
            const toTrunk = committing.filter((p) => p.startsWith("trunk/")).length, toAssets = committing.length - toTrunk;
            rememberMessage(product.id, message);
            setDraft({ message: "", checked: draft.checked.filter((p) => !committing.includes(p)) });
            setCommitting(undefined);
            const now = Date.now();
            wc.setOp({ state: "done", title: `Committed r${revision}`, command: message, startedAt: now, endedAt: now,
              detail: `${[toTrunk && `${toTrunk} to trunk`, toAssets && `${toAssets} to assets`].filter(Boolean).join(", ")}. Nothing was released${toTrunk ? `: sites keep getting ${stableTag ?? "the Stable tag"}` : ""}.`,
              actions: toTrunk && onNewRelease ? <button className="btn sm" onClick={onNewRelease}>Release as New Version…</button> : undefined });
            wc.load(); onChanged();
          }} />
      )}
      {reverting && (
        <RevertSheet product={product} paths={reverting} statusOf={statusOf} onClose={() => setReverting(undefined)}
          onDone={(backup) => {
            const n = reverting.length;
            setDraft({ ...draft, checked: draft.checked.filter((p) => !reverting.includes(p)) });
            setReverting(undefined);
            const now = Date.now();
            wc.setOp({ state: "done", title: `Reverted ${n} ${n === 1 ? "item" : "items"}`, detail: "The changes were backed up first.", startedAt: now, endedAt: now,
              actions: <button className="btn sm" onClick={() => api.reveal(backup).catch(() => {})}>{IS_MAC ? "Show Backup in Finder" : "Show Backup"}</button> });
            wc.load(); onChanged();
          }} />
      )}
    </div></div>
  );
}

/** Deletes one assets/ file on WordPress.org in a single commit (design-preview/files-delete-and-wrap.html, A). */
function DeleteAssetSheet({ product, path, onClose, onDone, onEdit }: { product: Product; path: string; onClose: () => void; onDone: (revision: number) => void; onEdit?: () => void }) {
  const name = path.split("/").pop() ?? path;
  const [message, setMessage] = useState(`Remove ${name} from assets`);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<{ text: string; credentials: boolean }>();
  const copy = useAsync(() => screenApi.assetFolderCopy(product.id, path), `${product.id}:${path}`);
  async function remove() {
    setWorking(true); setError(undefined);
    try { const revision = await screenApi.deleteAsset(product.id, path, message); loginEvents.ok(product.id); onDone(revision); }
    catch (e) { if (needsCredentials(e)) loginEvents.failed(product.id); setError({ text: errorText(e), credentials: needsCredentials(e) }); setWorking(false); }
  }
  const folder = copy.data?.slice(0, -name.length - 1).replace(/^\/Users\/[^/]+/, "~");
  return (
    <div className="scrim" onClick={() => !working && onClose()}>
      <div className="card sheet" style={{ width: 480 }} onClick={(e) => e.stopPropagation()}>
        <h3>Delete {name} from WordPress.org?</h3>
        <p className="muted">ReleaseDock removes it from <b>assets/</b> and commits only this file, right away. Nothing else in the working copy is committed, and no new version is released.</p>
        <div className="files-list" style={{ margin: "12px 0" }}><div className="f"><span className="st D"><i>D</i></span><span className="ell">{path}</span></div></div>
        <input className="field" style={{ width: "100%" }} value={message} onChange={(e) => setMessage(e.target.value)} aria-label="Commit message" />
        {folder && <div className="banner orange" style={{ marginTop: 10 }}><Ic name="warn" /><span><b>{name}</b> is also in your assets folder <span className="mono">{folder}</span>. Delete it there too, or the next release puts it back.</span></div>}
        {error && <p className="selectable" style={{ color: "var(--red)", marginTop: 8 }}>{error.text}{error.credentials && onEdit && <> <button className="link" onClick={onEdit}>Save the SVN password…</button></>}</p>}
        <div className="actions">
          <button className="btn" disabled={working} onClick={onClose}>Cancel</button>
          <button className="btn danger" disabled={working || !message.trim()} onClick={remove}>{working ? "Deleting…" : "Delete and Commit"}</button>
        </div>
      </div>
    </div>
  );
}

/** Lists the chosen changes by area, the way the commit and revert sheets show them. */
function ChosenList({ paths, statusOf }: { paths: string[]; statusOf: Map<string, { status: string }> }) {
  const areas = [...new Set(paths.map((p) => (p.includes("/") ? p.split("/")[0] : "")))];
  return (
    <div className="files-list chosen">
      {areas.map((a) => {
        const inArea = paths.filter((p) => (a ? p.startsWith(`${a}/`) : !p.includes("/")));
        return [
          <div key={`h:${a}`} className="gh">{a ? `${a}/` : "Working copy"} ({inArea.length})</div>,
          ...inArea.map((p) => {
            const status = statusOf.get(p)?.status ?? "modified";
            const letter = LETTER[status] ?? "M";
            return <div key={p} className="f"><span className={`st ${letter === "U" ? "U" : letter === "!" ? "C" : letter}`}><i>{letter}</i></span><span className="ell">{p}</span><span className="ln muted">{LABEL[status] ?? status}</span></div>;
          }),
        ];
      })}
    </div>
  );
}

/** Commits the chosen trunk/ and assets/ changes as one revision (design-preview/selective-commit.html). */
function CommitSheet({ product, stable, paths, statusOf, message, onMessage, left, forgotten, onClose, onDone, onEdit }: {
  product: Product; stable?: string; paths: string[]; statusOf: Map<string, { status: string }>; message: string; onMessage: (message: string) => void;
  left: number; forgotten: string[]; onClose: () => void; onDone: (revision: number, message: string) => void; onEdit?: () => void;
}) {
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<{ text: string; credentials: boolean }>();
  const [recentMenu, setRecentMenu] = useState<ContextMenuRequest>();
  const field = useRef<HTMLTextAreaElement>(null);
  const sized = useRememberedSize("commit");
  useEffect(() => { field.current?.focus(); }, []);
  const toTrunk = paths.some((p) => p.startsWith("trunk/"));
  const toAssets = paths.some((p) => p.startsWith("assets/"));
  const readme = paths.includes("trunk/readme.txt");
  // What sites get now, and whether the committed readme would point them elsewhere (the core refuses that).
  const live = product.currentVersion ?? undefined;
  const movesStable = readme && !!stable && !!live && stable.toLowerCase() !== live.toLowerCase();
  const firstLine = message.split("\n")[0].length;
  const ready = !working && paths.length > 0 && !!message.trim() && !movesStable;
  async function commit() {
    if (!ready) return;
    setWorking(true); setError(undefined);
    try { const revision = await screenApi.commitChanges(product.id, paths, message.trim()); loginEvents.ok(product.id); onDone(revision, message.trim()); }
    catch (e) { if (needsCredentials(e)) loginEvents.failed(product.id); setError({ text: errorText(e), credentials: needsCredentials(e) }); setWorking(false); }
  }
  function openRecent(button: HTMLElement) {
    const recent = readJson<RecentMessage[]>(recentKey(product.id), []);
    const r = button.getBoundingClientRect();
    setRecentMenu({ x: r.right - 300, y: r.bottom + 4, items: recent.length === 0 ? [{ head: "No recent messages yet" }] : [
      { head: `Recent messages for ${product.name}` },
      ...recent.map((m): MenuSpec => ({ text: m.text.split("\n")[0], note: ago(m.at), run: () => { onMessage(m.text); field.current?.focus(); } })),
      "-",
      { text: "Clear Recent Messages", run: () => writeJson(recentKey(product.id), []) },
    ] });
  }
  return (
    <div className="scrim" {...backdropClose(() => !working && onClose())}>
      <div className="card sheet commit-sheet resizable" ref={sized} style={{ width: 560 }} onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); commit(); } if (e.key === "Escape" && !working) onClose(); }}>
        <h3>Commit {paths.length} {paths.length === 1 ? "item" : "items"} to WordPress.org</h3>
        <p className="muted">{toTrunk
          ? <>Nothing is released: sites keep getting {live ? <><b>{live}</b></> : "the Stable tag"} until you release a new version.{readme && stable && (!live || stable.toLowerCase() === live.toLowerCase()) && <> Your readme.txt keeps <b>Stable tag {stable}</b>.</>}</>
          : <>Only <b>assets/</b>: the plugin page's images change; what sites install doesn't.</>}</p>
        <ChosenList paths={paths} statusOf={statusOf} />
        <div className="msg">
          <div className="msg-head"><label htmlFor="commit-message">Message</label><span className="spacer" />
            <button className={`popbtn${recentMenu ? " open" : ""}`} aria-haspopup="menu" onClick={(e) => openRecent(e.currentTarget)}>
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden><circle cx="8" cy="8" r="5.75" /><path d="M8 4.75V8l2.25 1.5" /></svg>Recent
              <svg className="chev" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden><path d="M2 3.5l3 3 3-3" /></svg></button>
          </div>
          <textarea id="commit-message" ref={field} className="msg-field" rows={3} placeholder="What changed, e.g. Work in progress: ticker speed setting" value={message} onChange={(e) => onMessage(e.target.value)} />
          <div className="msg-foot"><span>The first line is the summary shown in Activity and on Trac.</span><span className={firstLine > 72 ? "long" : undefined}>{firstLine} / 72</span></div>
        </div>
        {movesStable && <div className="banner red" style={{ marginTop: 10 }}><Ic name="warn" /><span>Your readme.txt changes the Stable tag from <b>{live}</b> to <b>{stable}</b>, which changes what sites get. Keep {live} to commit it here, or release with New Release.</span></div>}
        {forgotten.length > 0 && <div className="banner blue" style={{ marginTop: 10 }}><Ic name="info" /><span><b>{forgotten.join(", ")}</b> {forgotten.length === 1 ? "is" : "are"} new and not selected. Tick {forgotten.length === 1 ? "it" : "them"} if this work needs {forgotten.length === 1 ? "it" : "them"}.</span></div>}
        {toAssets && product.assetsPath && <div className="banner orange" style={{ marginTop: 8 }}><Ic name="warn" /><span>Your assets folder <span className="mono">{product.assetsPath.replace(/^\/Users\/[^/]+/, "~")}</span> is copied to assets/ at every release. Make the same change there, or the next release undoes it.</span></div>}
        {left > 0 && <div className="banner orange" style={{ marginTop: 8 }}><Ic name="warn" /><span><b>{left} change{left === 1 ? "" : "s"} stay local.</b> New Release needs a clean working copy: commit or revert {left === 1 ? "it" : "them"} before releasing.</span></div>}
        {error && <p className="selectable" style={{ color: "var(--red)", marginTop: 8 }}>{error.text}{error.credentials && onEdit && <> <button className="link" onClick={onEdit}>Save the SVN password…</button></>}</p>}
        <div className="actions">
          <span className="faint" style={{ marginRight: "auto", fontSize: 11.5 }}>{IS_MAC ? "⌘↩" : "Ctrl+Enter"} commits · your message is kept if you cancel</span>
          <button className="btn" disabled={working} onClick={onClose}>Cancel</button>
          <button className="btn blue" disabled={!ready} onClick={commit}>{working ? "Committing…" : `Commit ${items(paths.length)}`}</button>
        </div>
      </div>
      {recentMenu && <div onClick={(e) => e.stopPropagation()}><ContextMenu request={recentMenu} onClose={() => setRecentMenu(undefined)} /></div>}
    </div>
  );
}

/** Backs up the chosen changes and reverts only them. */
function RevertSheet({ product, paths, statusOf, onClose, onDone }: { product: Product; paths: string[]; statusOf: Map<string, { status: string }>; onClose: () => void; onDone: (backup: string) => void }) {
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string>();
  async function revert() {
    setWorking(true); setError(undefined);
    try { onDone(await screenApi.revertFiles(product.id, paths)); }
    catch (e) { setError(errorText(e)); setWorking(false); }
  }
  return (
    <div className="scrim" onClick={() => !working && onClose()}>
      <div className="card sheet" style={{ width: 540 }} onClick={(e) => e.stopPropagation()}>
        <h3>Revert {paths.length} {paths.length === 1 ? "item" : "items"}?</h3>
        <p className="muted">ReleaseDock copies them to the Backups folder first, then puts them back the way WordPress.org has them. New files are removed. <b>The revert itself can't be undone</b>: the backup is how you get these changes back.</p>
        <ChosenList paths={paths} statusOf={statusOf} />
        {error && <p className="selectable" style={{ color: "var(--red)", marginTop: 8 }}>{error}</p>}
        <div className="actions">
          <button className="btn" disabled={working} onClick={onClose}>Cancel</button>
          <button className="btn danger" disabled={working} onClick={revert}>{working ? "Reverting…" : `Back Up and Revert ${items(paths.length)}`}</button>
        </div>
      </div>
    </div>
  );
}

/** One file's changes: here (against the last update) and, when WordPress.org has newer ones, what Update brings. */
function FileDetail({ product, entry, status, incoming, onReveal, onEditFile, onBlame, onHistory, onExpand, onClose }: {
  product: Product; entry: TreeEntry; status?: string; incoming?: string; onReveal: () => void; onEditFile?: () => void; onBlame?: () => void;
  onHistory?: () => void; onExpand?: () => void; onClose?: () => void;
}) {
  const isImage = IMAGE.test(entry.name);
  const [split, setSplit] = useState(false);
  const diff = useAsync(() => (status && !isImage && status !== "unversioned" ? screenApi.fileDiff(product.id, entry.path) : Promise.resolve("")), `${product.id}:${entry.path}:${status ?? ""}`);
  const file = useMemo(() => parseDiff(diff.data ?? "")[0], [diff.data]);
  // Files the server added aren't here yet, so there's nothing to compare; everything else gets BASE→HEAD.
  const showIncoming = !!incoming && incoming !== "added" && !isImage;
  const inc = useAsync(() => (showIncoming ? screenApi.incomingDiff(product.id, entry.path) : Promise.resolve("")), `${product.id}:${entry.path}:in:${incoming ?? ""}`);
  const incFile = useMemo(() => parseDiff(inc.data ?? "")[0], [inc.data]);
  const anyDiff = !isImage && (!!file || !!incFile);
  const letter = status ? LETTER[status] ?? "M" : undefined;
  return (
    <>
      <div className="row-flex">
        {letter && <span className={`st ${letter === "U" ? "U" : letter}`}><i>{letter}</i></span>}
        <b className="mono ell" style={{ fontSize: 12 }} title={entry.path}>{entry.path}</b>
      </div>
      <div className="muted" style={{ fontSize: 11.5, marginTop: 3 }}>{entry.revision ? `Last changed in r${entry.revision}` : status === "unversioned" ? "Not in SVN yet" : ""}{entry.size != null ? ` · ${kb(entry.size)}` : ""}</div>
      <div className="row-flex diff-tools"><span className="spacer" />
        {anyDiff && <><WhitespaceToggle /><WrapToggle /></>}
        {anyDiff && <div className="toggle2"><button className={!split ? "on" : ""} onClick={() => setSplit(false)}>Inline</button><button className={split ? "on" : ""} onClick={() => setSplit(true)}>Split</button></div>}
      </div>
      {isImage ? <ImageCompare product={product} path={entry.path} changed={!!status && status !== "unversioned" && status !== "added"} />
        : !status ? (incoming ? null : <p className="muted" style={{ marginTop: 12 }}>No local changes.</p>)
        : status === "unversioned" ? <p className="muted" style={{ marginTop: 12 }}>A new file that isn't in SVN yet. A release adds it if it's part of the package.</p>
        : diff.loading && !diff.data ? <p className="muted" style={{ marginTop: 12 }}><span className="spinner" /> Reading the change…</p>
        : diff.error ? <p className="selectable" style={{ color: "var(--red)", marginTop: 12 }}>{diff.error}</p>
        : file ? <DiffView file={file} split={split} title={entry.path} /> : <p className="muted" style={{ marginTop: 12 }}>No text changes to show.</p>}
      {incoming && <>
        <div className="fd-sub"><span className="st S"><i>↓</i></span><b>Coming from WordPress.org</b><span className="muted">{LABEL[incoming] ?? incoming} there · Update brings it</span></div>
        {!showIncoming ? <p className="muted">{incoming === "added" ? "A new file on WordPress.org; it isn't in your working copy yet." : "Images are compared after Update."}</p>
          : inc.loading && !inc.data ? <p className="muted"><span className="spinner" /> Asking WordPress.org…</p>
          : inc.error ? <p className="selectable" style={{ color: "var(--red)" }}>{inc.error}</p>
          : incFile ? <DiffView file={incFile} split={split} title={`${entry.path} on WordPress.org`} /> : <p className="muted">No text changes to show.</p>}
      </>}
      <div className="d-acts"><button className="btn sm" onClick={onReveal}>{IS_MAC ? "Show in Finder" : "Show in Folder"}</button>
        {onHistory && <button className="btn sm" title="Every commit that changed this file" onClick={onHistory}>Show History</button>}
        {onExpand && anyDiff && <button className="btn sm" title="Show the changes full size (double-click or Return)" onClick={onExpand}>Expand</button>}
        {onBlame && <button className="btn sm" title="Who changed each line, and in which commit (svn blame)" onClick={onBlame}>Show Authors</button>}
        {onEditFile && <button className="btn sm blue" title={`Edit this file (${IS_MAC ? "⌘E" : "Ctrl+E"})`} onClick={onEditFile}>Edit</button>}
        {onClose && <button className="btn sm" style={{ marginLeft: "auto" }} onClick={onClose}>Close</button>}</div>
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
        {!facts.stableTag ? row("bad", "No Stable tag: WordPress.org gives sites what is in trunk", "stable")
          : facts.stableTag.toLowerCase() === "trunk" ? row("warn", "Stable tag trunk: every commit to trunk reaches sites", "stable")
          : row("ok", `Stable tag ${facts.stableTag}`, "stable")}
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
