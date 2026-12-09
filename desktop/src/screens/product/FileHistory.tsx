// Show History: every commit that changed one file, newest first, with what each commit did to it
// (design-preview/file-history-and-more.html, B).
import { useEffect, useMemo, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ActivityEntry, errorText, Product, screenApi } from "../../api";
import { ago } from "../format";
import { Linkify } from "../../components/Linkify";
import { DiffView, parseDiff, WhitespaceToggle, WrapToggle } from "./DiffView";
import { directoryLinks, useAsync } from "./shared";

export function FileHistory({ product, path, onClose }: { product: Product; path: string; onClose: () => void }) {
  const [limit, setLimit] = useState(50);
  const [entries, setEntries] = useState<ActivityEntry[]>();
  const [error, setError] = useState<string>();
  const [revision, setRevision] = useState<number>();
  const [split, setSplit] = useState(false);
  const links = directoryLinks(product.svnRepositoryURL);
  useEffect(() => {
    setError(undefined);
    screenApi.fileHistory(product.id, path, limit).then(setEntries, (e) => setError(errorText(e)));
  }, [product.id, path, limit]);
  const current = entries?.find((e) => e.revision === revision) ?? entries?.[0];
  const diff = useAsync(() => (current ? screenApi.commitDiff(product.id, current.revision) : Promise.resolve("")), `${product.id}:${current?.revision ?? ""}`);
  // The commit's diff, narrowed to this file (svn prints repository paths, so match the end).
  const file = useMemo(() => parseDiff(diff.data ?? "").find((f) => f.path === path || f.path.endsWith(`/${path}`)), [diff.data, path]);
  // j/k or ↑/↓ move through the commits.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey || !entries?.length) return;
      if (ev.target instanceof HTMLElement && ev.target.closest("input, textarea")) return;
      if (ev.key === "Escape") { onClose(); return; }
      const step = ev.key === "j" || ev.key === "ArrowDown" ? 1 : ev.key === "k" || ev.key === "ArrowUp" ? -1 : 0;
      if (!step) return;
      ev.preventDefault();
      const at = entries.findIndex((e) => e.revision === current?.revision);
      const next = entries[Math.min(entries.length - 1, Math.max(0, at + step))];
      setRevision(next.revision);
      document.querySelector(`[data-rev="${next.revision}"]`)?.scrollIntoView({ block: "nearest" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return (
    <div className="qe fhist">
      <div className="qe-bar">
        <span className="qe-path">{product.slug} / <b>{path}</b></span>
        <span className="acts">
          {links && <button className="btn sm web" onClick={() => openUrl(`${links.trac}/log/${links.slug}/${path}`)}>Open in Trac ↗</button>}
          <button className="btn sm" onClick={onClose}>Close</button>
        </span>
      </div>
      <div className="reach">
        {entries ? <span>{entries.length === 0 ? "No commits changed this file yet." : `${entries.length}${entries.length === limit ? "+" : ""} commit${entries.length === 1 ? "" : "s"} changed this file, newest first.`}</span>
          : !error && <span><span className="spinner" /> Reading the file's history (svn log)…</span>}
      </div>
      {error && <div className="qe-msg"><p className="selectable" style={{ color: "var(--red)" }}>{/not found|E160013|E170000/.test(error) ? "This file isn't on WordPress.org yet, so it has no history there." : error}</p></div>}
      {entries && entries.length > 0 && (
        <div className="fh-body">
          <div className="fh-list" role="listbox" aria-label="Commits">
            {entries.map((e) => (
              <button key={e.revision} data-rev={e.revision} role="option" aria-selected={e.revision === current?.revision} className={`fh-row${e.revision === current?.revision ? " on" : ""}`} onClick={() => setRevision(e.revision)}>
                <span className="fh-top"><b>r{e.revision}</b>{e.tag && <span className="tag green">{e.tag}</span>}<span className="spacer" /><span className="faint">{e.date ? ago(new Date(e.date)) : ""}</span></span>
                <span className="fh-msg">{e.message.split("\n")[0] || "(no message)"}</span>
                <span className="faint">{e.author ?? "unknown"}</span>
              </button>
            ))}
            {entries.length === limit && <button className="btn sm" style={{ margin: 8 }} onClick={() => setLimit(limit + 50)}>Load 50 More</button>}
          </div>
          <div className="fh-detail pv3">
            {current && <>
              <div className="row-flex"><b>r{current.revision}</b><span className="muted">{current.author ?? "unknown"} · {current.date ? new Date(current.date).toLocaleString() : ""}</span><span className="spacer" />
                <WhitespaceToggle /><WrapToggle />
                <div className="toggle2"><button className={!split ? "on" : ""} onClick={() => setSplit(false)}>Inline</button><button className={split ? "on" : ""} onClick={() => setSplit(true)}>Split</button></div></div>
              <p className="selectable fh-full"><Linkify text={current.message || "(no message)"} /></p>
              {diff.loading && !diff.data ? <p className="muted"><span className="spinner" /> Reading the change…</p>
                : diff.error ? <p className="selectable" style={{ color: "var(--red)" }}>{diff.error}</p>
                : file ? <DiffView file={file} split={split} title={path} />
                : <p className="muted">No text changes to this file in r{current.revision} (it was added, copied, removed or is binary).</p>}
              {links && <div className="d-acts"><button className="btn sm web" onClick={() => openUrl(`${links.trac}/changeset/${current.revision}`)}>Open r{current.revision} in Trac ↗</button></div>}
            </>}
          </div>
        </div>
      )}
    </div>
  );
}
