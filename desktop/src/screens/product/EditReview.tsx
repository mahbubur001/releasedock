// Review & Commit for an edited file (design-preview/edit-file.html §3): the diff of this one file, the checks
// that fit it, and the commit message. Kept apart from FileEditor so CodeMirror loads only with the editor.
import { useEffect, useMemo, useState } from "react";
import { backdropClose, useRememberedSize } from "../../components/Resize";
import { editApi, errorText, Product, screenApi } from "../../api";
import { DiffView, parseDiff, WhitespaceToggle, WrapToggle } from "./DiffView";

/** Review & Commit: the diff of this one file, the checks that fit it, and the commit message. */
export function ReviewSheet({ product, path, stableTag, onBack, onCommit, message: kept, onMessage }: {
  product: Product; path: string; stableTag?: string | null; onBack: () => void; onCommit: (message: string) => void;
  /** The message typed last time for this file, kept after Back or a failed commit. */
  message?: string; onMessage: (message: string) => void;
}) {
  const [diff, setDiff] = useState<string>();
  const [checks, setChecks] = useState<{ state: string; text: string }[]>();
  const [error, setError] = useState<string>();
  const name = path.split("/").pop() ?? path;
  const [message, setMessageState] = useState(kept ?? `Update ${name}`);
  const setMessage = (m: string) => { setMessageState(m); onMessage(m); };
  useEffect(() => {
    screenApi.fileDiff(product.id, path).then(setDiff, (e) => setError(errorText(e)));
    editApi.checks(product.id, path).then(setChecks, (e) => setChecks([{ state: "warning", text: `The checks couldn't run: ${errorText(e)}` }]));
  }, [product.id, path]);
  const file = useMemo(() => parseDiff(diff ?? "")[0], [diff]);
  const blocked = checks?.some((c) => c.state === "error");
  const sized = useRememberedSize("review");
  return (
    <div className="scrim" {...backdropClose(onBack)}>
      <div className="rv resizable" ref={sized} role="dialog" aria-label={`Commit ${path}`} onClick={(e) => e.stopPropagation()}>
        <div className="rv-head"><h3>Commit {path}</h3><p>{product.name} · {(() => { try { return new URL(product.svnRepositoryURL).host; } catch { return product.svnRepositoryURL; } })()}</p></div>
        <div className="rv-body pv3">
          {error ? <p className="selectable" style={{ color: "var(--red)" }}>{error}</p>
            : !diff ? <div className="waiting-rows"><div className="r"><span className="sk" style={{ width: "60%" }} /></div><div className="r"><span className="sk" style={{ width: "45%" }} /></div></div>
            : file ? <><div className="row-flex"><span className="spacer" /><WhitespaceToggle /><WrapToggle /></div><DiffView file={file} split={false} title={path} /></> : <p className="muted">No text changes to commit.</p>}
          <div className="rv-checks">
            {!checks ? <span className="muted"><span className="spinner" /> Checking the file…</span>
              : checks.map((c, i) => <span key={i} className={`chk-${c.state}`}>{c.text}</span>)}
          </div>
          <label className="f" htmlFor="rd-commit-message">Commit message</label>
          <input id="rd-commit-message" className="field" value={message} onChange={(e) => setMessage(e.target.value)} />
        </div>
        <div className="rv-foot">
          <span className="note">Sites keep getting {stableTag ?? "the Stable tag"}. To ship this to sites, release a new version.</span>
          <button className="btn" onClick={onBack}>Back to Editing</button>
          <button className="btn blue" disabled={!message.trim() || !file || blocked || !checks} title={blocked ? "Fix the problems the checks found first" : undefined} onClick={() => onCommit(message.trim())}>Commit to Trunk</button>
        </div>
      </div>
    </div>
  );
}
