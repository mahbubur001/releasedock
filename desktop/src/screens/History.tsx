import { useState } from "react";
import { errorText, ReleaseRow, releases as releasesApi } from "../api";
import { ago, releaseTitle, stateLabel, stateTone } from "./format";

interface Props {
  releases: ReleaseRow[];
  onChanged: () => void;
  /** Continues an unfinished release in New Release (Swift “Continue in New Release”). */
  onOpenRelease: (id: string) => void;
}

const TERMINAL = ["completed", "failed", "cancelled"];

/** Release history, with Swift's recovery actions (design-preview/recovery.html). */
export function History({ releases, onChanged, onOpenRelease }: Props) {
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [confirmRetry, setConfirmRetry] = useState<ReleaseRow>();

  async function perform(row: ReleaseRow, action: () => Promise<unknown>) {
    setBusy(row.id); setError(undefined);
    try { await action(); } catch (e) { setError(errorText(e)); } finally { setBusy(undefined); onChanged(); }
  }

  return (
    <div className="tbl-wrap" style={{ paddingTop: 10 }}>
      {error && <div className="card problem"><b>Could not finish that</b><p className="selectable">{error}</p></div>}
      <table className="table">
        <thead><tr><th>Release</th><th>State</th><th>Kind</th><th>Revision</th><th>When</th><th></th></tr></thead>
        <tbody>
          {releases.map((r) => (
            <tr key={r.id}>
              <td><b>{releaseTitle(r)}</b>{r.previousVersion && <span className="faint"> from {r.previousVersion}</span>}</td>
              <td><span className={`tag ${stateTone(r.state)}`}>{stateLabel[r.state] ?? r.state}</span></td>
              <td>{r.mode === "dryRun" ? "Dry run" : r.kind === "readmeUpdate" ? "Readme update" : "Version"}</td>
              <td className="num">{r.committedRevision ? `r${r.committedRevision}` : ""}</td>
              <td>{ago(r.createdAt)}</td>
              <td className="acts">
                {busy === r.id && <span className="spinner" />}
                {r.state === "recoveryRequired" && (
                  <>
                    {r.verifiedNotCommitted && (
                      <>
                        <button className="btn sm danger" disabled={!!busy} onClick={() => perform(r, () => releasesApi.abandon(r.id))}>Abandon</button>
                        <button className="btn sm" disabled={!!busy} onClick={() => setConfirmRetry(r)}>Publish Again…</button>
                      </>
                    )}
                    <button className="btn sm blue" disabled={!!busy} onClick={() => perform(r, () => releasesApi.recover(r.id))}>Inspect Repository</button>
                  </>
                )}
                {!TERMINAL.includes(r.state) && r.state !== "recoveryRequired" && (
                  <button className="btn sm blue" disabled={!!busy} onClick={() => onOpenRelease(r.id)}>Continue in New Release</button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {confirmRetry && (
        <div className="scrim" onClick={() => setConfirmRetry(undefined)}>
          <div className="card sheet" onClick={(e) => e.stopPropagation()}>
            <h3>Publish {confirmRetry.productName} {confirmRetry.version ?? ""} again?</h3>
            <p className="muted">The repository was inspected and the previous commit did not land.</p>
            <div className="actions">
              <button className="btn" onClick={() => setConfirmRetry(undefined)}>Cancel</button>
              <button className="btn blue" onClick={() => { const row = confirmRetry; setConfirmRetry(undefined); perform(row, () => releasesApi.approveAndPublish(row.id)); }}>Publish</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
