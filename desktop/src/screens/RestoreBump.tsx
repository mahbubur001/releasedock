// Restore an Older Version and Bump Version (design-preview/restore-and-bump.html), ported from
// the Swift app's RestoreVersionSheet and VersionBumpSheet. Messages are copied from Swift.
import { ReactNode, useEffect, useRef, useState } from "react";
import { bumpApi, BumpPreview, errorText, Product, ReleaseMode, restoreApi, RestoreChoices } from "../api";

/** Typed notes kept after Cancel, like the Swift app's `model.drafts` (for this session). */
const drafts = new Map<string, string>();

export interface RestoreRequest {
  productId: string;
  oldVersion: string;
  newVersion: string;
  notes: string;
  mode: ReleaseMode;
}

function Sheet({ width, onClose, children }: { width: number; onClose: () => void; children: ReactNode }) {
  return (
    <div className="psheet-scrim rb-scrim" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="rb-sheet" style={{ width }} role="dialog">{children}</div>
    </div>
  );
}

const WarnIcon = () => (
  <svg width="14" height="14" viewBox="0 0 16 16" style={{ flex: "none", marginTop: 2 }}><path d="M8 1.5 15 14H1z" fill="currentColor" /><path d="M8 6v4M8 11.6v.1" stroke="#000" strokeWidth="1.5" /></svg>
);

// MARK: Restore

function suggestedNotes(restoring: string, current?: string | null) {
  return `Restores the ${restoring} code` + (current ? ` after a problem in ${current}.` : ".");
}

export function RestoreSheet({ product, canStart: allowed, autoStart, onClose, onStart }: {
  product: Product;
  /** Debug launch hook: start as soon as the form allows it. */
  autoStart?: boolean;
  /** False while svn is missing or another release is running. */
  canStart: boolean;
  onClose: () => void;
  onStart: (request: RestoreRequest) => void;
}) {
  const [options, setOptions] = useState<RestoreChoices>();
  const [loadError, setLoadError] = useState<string>();
  const [restoring, setRestoring] = useState("");
  const [newVersion, setNewVersion] = useState("");
  const [notes, setNotes] = useState("");
  const [dryRun, setDryRun] = useState(false);
  /** undefined while the version is being checked; null when it is fine. */
  const [problem, setProblem] = useState<string | null>();
  const notesEdited = useRef(false);
  const started = useRef(false);
  const draftKey = `restore-notes-${product.id}`;

  useEffect(() => {
    restoreApi.options(product.id).then((loaded) => {
      const first = loaded.olderVersions[0] ?? "";
      setOptions(loaded);
      setRestoring(first);
      setNewVersion(loaded.suggestedVersion ?? "");
      const saved = drafts.get(draftKey);
      if (saved !== undefined) { setNotes(saved); notesEdited.current = true; }
      else if (first) setNotes(suggestedNotes(first, loaded.currentVersion));
    }, (e) => setLoadError(errorText(e)));
  }, [product.id, draftKey]);

  // Swift suggestNotes(): follows the chosen version until the user edits the text.
  const chooseRestoring = (version: string) => {
    setRestoring(version);
    if (!notesEdited.current) setNotes(suggestedNotes(version, options?.currentVersion));
  };

  useEffect(() => {
    if (!options || options.olderVersions.length === 0) return setProblem(null);
    setProblem(undefined);
    let current = true;
    restoreApi.problem(newVersion, options.highestVersion).then((p) => { if (current) setProblem(p); });
    return () => { current = false; };
  }, [newVersion, options]);

  const close = () => {
    if (started.current || !notesEdited.current) drafts.delete(draftKey);
    else drafts.set(draftKey, notes);
    onClose();
  };

  const canStart = allowed && !!options && options.olderVersions.length > 0 && !!restoring && !!newVersion && problem === null;
  const start = () => {
    if (!canStart) return;
    started.current = true;
    drafts.delete(draftKey);
    onStart({ productId: product.id, oldVersion: restoring, newVersion, notes, mode: dryRun ? "dryRun" : "assisted" });
  };
  const current = options?.currentVersion;
  useEffect(() => { if (autoStart && canStart && !started.current) start(); });

  return (
    <Sheet width={560} onClose={close}>
      <div className="rb-head">
        <h2>Restore an Older Version</h2>
        <p className="sub">Ships an older version's code again under a new, higher version, so sites on {current ?? "the current version"} update to it like any other update. Released versions stay as they are.</p>
      </div>
      <div className="rb-body">
        {options ? (
          options.olderVersions.length === 0 ? (
            <div className="rb-info">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><circle cx="8" cy="8" r="6.5" /><path d="M8 7v4M8 4.8v.1" /></svg>
              There is no released version older than {current ?? "the current one"}.
            </div>
          ) : (
            <>
              <div className="rb-grid">
                <span className="k">Restore code from</span>
                <span><select className="field" value={restoring} onChange={(e) => chooseRestoring(e.target.value)}>
                  {options.olderVersions.map((v) => <option key={v} value={v}>{v}</option>)}
                </select></span>
                <span className="k">Release it as</span>
                <span className="rb-line">
                  <input className="field" style={{ width: 120 }} aria-label="New version" value={newVersion} spellCheck={false}
                    onChange={(e) => setNewVersion(e.target.value)} onKeyDown={(e) => e.key === "Enter" && start()} />
                  {options.highestVersion && <span className="muted small">newer than {options.highestVersion}</span>}
                </span>
                <span className="k">Mode</span>
                <label className="rb-check"><input type="checkbox" checked={dryRun} onChange={(e) => setDryRun(e.target.checked)} />Dry run (prepare and check, commit nothing)</label>
              </div>
              <div>
                <div className="muted small rb-label">Changelog entry (one line per bullet)</div>
                <textarea className="field rb-text" rows={3} spellCheck={false} value={notes} onChange={(e) => { setNotes(e.target.value); notesEdited.current = true; }} />
              </div>
              <p className="muted small">Next, New Release exports {restoring || "the version"} from SVN, sets the version to {newVersion || "the new one"} and runs every check. You review the changes before anything is committed.</p>
            </>
          )
        ) : loadError ? (
          <div className="rb-problem error"><WarnIcon />{loadError}</div>
        ) : (
          <div className="rb-line"><span className="spinner" /><span className="muted">Reading released versions…</span></div>
        )}
      </div>
      <div className="rb-foot">
        {problem && <span className="rb-problem"><WarnIcon />{problem}</span>}
        <span className="spacer" />
        <button className="btn" onClick={close}>Cancel</button>
        <button className="btn blue" disabled={!canStart} onClick={start}>Prepare Release</button>
      </div>
    </Sheet>
  );
}

// MARK: Bump

export function BumpSheet({ product, folder, onClose, onApplied }: {
  product: Product;
  folder: string;
  onClose: () => void;
  onApplied?: (version: string) => void;
}) {
  const [current, setCurrent] = useState<string | null>();
  const [suggestions, setSuggestions] = useState<[string, string][]>([]);
  const [newVersion, setNewVersion] = useState(() => drafts.get(`bump-${product.id}-version`) ?? "");
  const [notes, setNotes] = useState(() => drafts.get(`bump-${product.id}-notes`) ?? "");
  const [plan, setPlan] = useState<BumpPreview>();
  const [error, setError] = useState<string>();
  const [applied, setApplied] = useState<BumpPreview>();
  const request = useRef(0);

  useEffect(() => {
    bumpApi.start(product.id, folder).then((start) => {
      setCurrent(start.currentVersion ?? null);
      setSuggestions(start.suggestions);
      setNewVersion((v) => v || start.suggestions.find(([label]) => label === "Patch")?.[1] || "");
    }, (e) => setError(errorText(e)));
  }, [product.id, folder]);

  // Swift refresh(): the preview follows the version and notes; only the newest answer counts.
  useEffect(() => {
    if (applied) return;
    if (!newVersion) { setPlan(undefined); setError(undefined); return; }
    const id = ++request.current;
    bumpApi.plan(product.id, folder, newVersion, notes).then(
      (p) => { if (id === request.current) { setPlan(p); setError(undefined); } },
      (e) => { if (id === request.current) { setPlan(undefined); setError(errorText(e)); } },
    );
  }, [product.id, folder, newVersion, notes, applied]);

  const close = () => {
    const key = `bump-${product.id}`;
    if (applied) { drafts.delete(`${key}-notes`); drafts.delete(`${key}-version`); }
    else {
      if (notes) drafts.set(`${key}-notes`, notes); else drafts.delete(`${key}-notes`);
      if (newVersion) drafts.set(`${key}-version`, newVersion); else drafts.delete(`${key}-version`);
    }
    onClose();
  };

  const apply = async () => {
    if (!plan) return;
    try {
      const version = await bumpApi.apply(folder);
      setApplied(plan);
      onApplied?.(version);
    } catch (e) {
      // Re-plan against the folder as it is now (Swift refresh()), but keep the reason visible.
      setError(errorText(e));
      const id = ++request.current;
      bumpApi.plan(product.id, folder, newVersion, notes).then(
        (p) => { if (id === request.current) setPlan(p); },
        () => { if (id === request.current) setPlan(undefined); },
      );
    }
  };

  return (
    <Sheet width={620} onClose={close}>
      <div className="rb-head">
        <h2>Bump Version</h2>
        <div className="mono muted rb-folder" title={folder}>{folder}</div>
      </div>
      <div className="rb-body">
        {applied ? (
          <div>
            <div className="rb-ok">
              <svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="currentColor" /><path d="m4.8 8.2 2.1 2.1 4.3-4.5" stroke="#fff" strokeWidth="1.6" fill="none" /></svg>
              Updated {applied.files} file(s) to {applied.newVersion}.
            </div>
            <p className="muted small" style={{ marginTop: 6 }}>Commit these changes to Git before releasing, so the release matches a commit.</p>
          </div>
        ) : (
          <>
            <div className="rb-line">
              <span className="muted">Current</span>
              <b className="tabular">{current ?? "—"}</b>
              <span className="muted">→</span>
              <input className="field" style={{ width: 120 }} aria-label="New version" spellCheck={false} value={newVersion} onChange={(e) => setNewVersion(e.target.value)} />
              {[...suggestions].reverse().map(([label, version]) => (
                <button key={label} className="btn sm" title={version} onClick={() => setNewVersion(version)}>{label}</button>
              ))}
            </div>
            <div>
              <div className="muted small rb-label">Changelog notes (optional, one per line)</div>
              <textarea className="field rb-text" rows={3} spellCheck={false} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            {plan && (
              <div>
                <div className="rb-label rb-box-title">Changes</div>
                <div className="rb-changes mono selectable">
                  {plan.changes.map((c) => (
                    <div key={`${c.file}:${c.line}:${c.description}`}>
                      <div className="where">{c.file}{c.line > 0 ? `:${c.line}` : ""} · {c.description}</div>
                      {c.oldText && <div className="minus">− {c.oldText.trim()}</div>}
                      {c.newText.split("\n").map((line, i) => <div className="plus" key={i}>+ {line.trim()}</div>)}
                    </div>
                  ))}
                </div>
                {plan.notes.map((n) => (
                  <div className="rb-info" key={n} style={{ marginTop: 8 }}>
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><circle cx="8" cy="8" r="6.5" /><path d="M8 7v4M8 4.8v.1" /></svg>{n}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
      <div className="rb-foot">
        {error && !applied && <span className="rb-problem error"><WarnIcon />{error}</span>}
        <span className="spacer" />
        {applied ? (
          <button className="btn blue" onClick={close}>Done</button>
        ) : (
          <>
            <button className="btn" onClick={close}>Cancel</button>
            <button className="btn blue" disabled={!plan} onClick={apply}>Apply</button>
          </>
        )}
      </div>
    </Sheet>
  );
}
