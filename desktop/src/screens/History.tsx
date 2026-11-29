import { useEffect, useMemo, useState } from "react";
import {
  api, errorText, Product, productTabs, ReleaseRecord, ReleaseRow, releases as releasesApi, ReviewDetails, swiftDate, TranscriptEntry,
} from "../api";
import { ProductIcon } from "../components/ProductIcon";
import { ago, stateLabel, stateTone } from "./format";
import { formatSize, ReleaseSections } from "./NewRelease";

interface Props {
  releases: ReleaseRow[];
  products: Product[];
  onChanged: () => void;
  /** Continues an unfinished release in New Release (Swift “Continue in New Release”). */
  onOpenRelease: (id: string) => void;
}

const TERMINAL = ["completed", "failed", "cancelled"];

/** Every release attempt, newest first, with the same sections New Release shows (design-preview/history-detail.html). */
export function History({ releases, products, onChanged, onOpenRelease }: Props) {
  const [productFilter, setProductFilter] = useState<string>();
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string>();

  // Swift: product name, version or state, case-insensitive.
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return releases.filter((r) => (!productFilter || r.productId === productFilter)
      && (!q || r.productName.toLowerCase().includes(q) || (r.version ?? "").toLowerCase().includes(q)
        || (stateLabel[r.state] ?? r.state).toLowerCase().includes(q)));
  }, [releases, productFilter, search]);

  // Swift `selectFirstIfNeeded`.
  useEffect(() => {
    if (!shown.some((r) => r.id === selectedId)) setSelectedId(shown[0]?.id);
  }, [shown, selectedId]);

  function onKey(e: React.KeyboardEvent) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const index = shown.findIndex((r) => r.id === selectedId);
    const next = shown[Math.min(shown.length - 1, Math.max(0, index + (e.key === "ArrowDown" ? 1 : -1)))];
    if (next) setSelectedId(next.id);
  }

  const selected = releases.find((r) => r.id === selectedId);
  const typeOf = (id: string) => products.find((p) => p.id === id)?.type ?? "plugin";

  return (
    <div className="history">
      <aside className="history-list">
        <div className="history-filter">
          <input className="field" placeholder="Version or state" value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="chips">
            <button className={`chip ${!productFilter ? "on" : ""}`} onClick={() => setProductFilter(undefined)}>All</button>
            {products.map((p) => <button key={p.id} className={`chip ${productFilter === p.id ? "on" : ""}`} onClick={() => setProductFilter(p.id)}>{p.name}</button>)}
          </div>
        </div>
        {shown.length === 0 ? (
          <div className="empty-state"><b>No releases</b><span className="muted">{releases.length === 0 ? "Releases you prepare appear here." : "Nothing matches the filter."}</span></div>
        ) : (
          <div className="history-rows" tabIndex={0} onKeyDown={onKey}>
            {shown.map((r) => (
              <button key={r.id} className={`history-row ${r.id === selectedId ? "on" : ""}`} onClick={() => setSelectedId(r.id)}>
                <ProductIcon id={r.productId} type={typeOf(r.productId)} size={26} />
                <div><b>{r.productName} {r.version ?? ""}</b><small>{subtitle(r)}</small></div>
                <div className="end">
                  <span className={`tag ${stateTone(r.state)}`}>{stateLabel[r.state] ?? r.state}</span>
                  {r.committedRevision && <small>r{r.committedRevision}</small>}
                </div>
              </button>
            ))}
          </div>
        )}
      </aside>
      <main className="history-detail">
        {selected
          ? <Detail key={selected.id} row={selected} type={typeOf(selected.productId)} onChanged={onChanged} onOpenRelease={onOpenRelease} />
          : <div className="empty-state"><b>Select a release</b><span className="muted">Choose a release on the left to see what happened.</span></div>}
      </main>
    </div>
  );
}

/** Swift `HistoryRow.subtitle`. */
function subtitle(r: ReleaseRow): string {
  let what = r.kind === "readmeUpdate" ? "Readme update" : r.mode === "dryRun" ? "Dry run" : r.previousVersion ? `from ${r.previousVersion}` : "First release";
  if (r.restoresVersion) what = `Restores ${r.restoresVersion}` + (r.mode === "dryRun" ? " · dry run" : "");
  return `${what} · ${ago(r.createdAt)}`;
}

const modeName: Record<string, string> = { assisted: "Assisted", dryRun: "Dry Run", automatic: "Automatic" };
const dateTime = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const timeOnly = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });

/** Swift `ReleaseHistoryDetail`: actions, outcome, the review sections, Package, Timeline, Transcript. */
function Detail({ row, type, onChanged, onOpenRelease }: {
  row: ReleaseRow; type: Product["type"]; onChanged: () => void; onOpenRelease: (id: string) => void;
}) {
  const [record, setRecord] = useState<ReleaseRecord>();
  const [details, setDetails] = useState<ReviewDetails>();
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [confirmRetry, setConfirmRetry] = useState(false);

  // Reload whenever the row changes (a recovery, a publish, the directory monitor).
  useEffect(() => {
    let live = true;
    releasesApi.get(row.id).then((r) => { if (live && r) setRecord(r); }, (e) => live && setError(errorText(e)));
    releasesApi.review(row.id).then((d) => live && setDetails(d), () => {});
    productTabs.transcript(row.productId, row.id).then((t) => live && setTranscript(t), () => {});
    return () => { live = false; };
  }, [row.id, row.state, row.updatedAt]);

  async function perform(action: () => Promise<unknown>) {
    setBusy(true); setError(undefined);
    try { await action(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); onChanged(); }
  }

  if (!record) return error ? <div className="pad"><div className="card problem"><p className="selectable">{error}</p></div></div> : null;
  const published = record.state === "completed" && record.mode !== "dryRun";
  const inspection = record.inspection;
  const sourcePath = record.source?.zip?.path ?? record.source?.folder?.path;
  const v = record.verification;
  const clean = v && v.missingFiles.length === 0 && v.unexpectedFiles.length === 0 && v.checksumMismatches.length === 0;

  return (
    <>
      <header className="history-head">
        <ProductIcon id={record.productID} type={type} size={36} />
        <div>
          <h2>{record.productName} {record.version ?? ""}</h2>
          <div className="meta">
            <span className={`tag ${stateTone(record.state)}`}>{stateLabel[record.state] ?? record.state}</span>
            <span className="muted">{[record.releaseKind === "readmeUpdate" ? "Readme update" : undefined, modeName[record.mode] ?? record.mode, dateTime.format(swiftDate(record.createdAt))].filter(Boolean).join(" · ")}</span>
          </div>
        </div>
        <span className="spacer" />
        {busy && <span className="spinner" />}
        {record.state === "recoveryRequired" && (
          <>
            {record.verifiedNotCommitted && (
              <>
                <button className="btn danger" disabled={busy} onClick={() => perform(() => releasesApi.abandon(record.id))}>Abandon</button>
                <button className="btn" disabled={busy} onClick={() => setConfirmRetry(true)}>Publish Again…</button>
              </>
            )}
            <button className="btn blue" disabled={busy} onClick={() => perform(() => releasesApi.recover(record.id))}>Inspect Repository</button>
          </>
        )}
        {!TERMINAL.includes(record.state) && record.state !== "recoveryRequired" && (
          <button className="btn blue" disabled={busy} onClick={() => onOpenRelease(record.id)}>Continue in New Release</button>
        )}
        {record.manifestPath && <button className="btn" title="Show the release manifest in the file manager" onClick={() => api.reveal(record.manifestPath!).catch((e) => setError(errorText(e)))}>Show Manifest</button>}
      </header>
      <div className="history-body">
        {error && <div className="card problem"><b>Could not finish that</b><p className="selectable">{error}</p></div>}
        {published && (
          <div className="card status-card" style={{ marginTop: 0 }}>
            <span className="sym green">✓</span>
            <div><h3>Published in r{record.committedRevision}</h3>
              {v && <p className="muted">{clean ? "Every committed file matches the release (SHA-256)." : "Verification found differences."}</p>}
              {v?.tagURL && <div className="mono faint selectable err-line">{v.tagURL}</div>}</div>
          </div>
        )}
        {["failed", "cancelled", "recoveryRequired"].includes(record.state) && <StatusCard record={record} />}
        <ReleaseSections record={record} details={details} />

        {inspection && (
          <>
            <div className="h-sec">Package</div>
            <div className="card rows kv">
              {sourcePath && <div className="r"><span className="k">Source</span><span className="v mono selectable">{sourcePath}</span></div>}
              <div className="r"><span className="k">{inspection.sourceKind === "zip" ? "SHA-256" : "Tree digest"}</span><span className="v mono selectable">{inspection.sha256}</span></div>
              <div className="r"><span className="k">Files</span><span className="v">{inspection.includedEntries.filter((e) => e.kind === "file").length} included, {inspection.issues.filter((i) => i.excluded).length} excluded, {formatSize(inspection.totalUncompressedSize)}</span></div>
              {record.detected && <div className="r"><span className="k">Detected</span><span className="v">{record.detected.type === "theme" ? "Theme" : "Plugin"} “{record.detected.name ?? "?"}” in {record.detected.mainFile ?? "?"}</span></div>}
              {record.gitCommit && <div className="r"><span className="k">Git commit</span><span className="v mono selectable">{record.gitCommit}</span></div>}
            </div>
          </>
        )}

        <div className="h-sec">Timeline</div>
        <div className="card rows">
          {record.transitions.map((t, i) => (
            <div key={i} className="r">
              <span className="time">{timeOnly.format(swiftDate(t.at))}</span>
              <span className={`tag ${stateTone(t.to)}`}>{stateLabel[t.to] ?? t.to}</span>
              <span className="muted selectable">{t.note ?? ""}</span>
            </div>
          ))}
        </div>

        {transcript.length > 0 && (
          <>
            <div className="h-sec">Transcript <button className="btn sm" style={{ float: "right" }} onClick={() => navigator.clipboard.writeText(transcriptText(transcript))}>Copy</button></div>
            <div className="card transcript-list selectable">
              {transcript.map((e) => (
                <div key={e.id}>
                  <div className="cmd"><span className="p">$</span><span className="c">{e.command}</span><span className={`x ${ok(e) ? "ok" : "err"}`}>{e.operation} · {status(e)}</span></div>
                  {e.output && <div className="out">{e.output}</div>}
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {confirmRetry && (
        <div className="scrim" onClick={() => setConfirmRetry(false)}>
          <div className="card sheet" onClick={(e) => e.stopPropagation()}>
            <h3>Publish {record.productName} {record.version ?? ""} again?</h3>
            <p className="muted">The repository was inspected and the previous commit did not land.</p>
            <div className="actions">
              <button className="btn" onClick={() => setConfirmRetry(false)}>Cancel</button>
              <button className="btn blue" onClick={() => { setConfirmRetry(false); perform(() => releasesApi.approveAndPublish(record.id)); }}>Publish</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** Swift `statusCard` in `ReleaseHistoryDetail`, verbatim. */
function StatusCard({ record }: { record: ReleaseRecord }) {
  const recovery = record.state === "recoveryRequired";
  const title = record.state === "cancelled" ? "Cancelled"
    : recovery ? (record.verifiedNotCommitted ? "Verified: the commit is not in the repository" : "The commit outcome is uncertain")
    : "Stopped";
  const detail = record.state === "cancelled" ? "Stopped before commit. Nothing was sent to WordPress.org and the working copy was restored."
    : recovery ? (record.verifiedNotCommitted
      ? "Nothing reached WordPress.org. Publish again after reviewing, or abandon the release."
      : "ReleaseDock never retries blindly. Inspect the repository to find out whether the commit landed.")
    : "Nothing was committed.";
  return (
    <div className="card status-card" style={{ marginTop: 0 }}>
      <span className={`sym ${recovery ? "orange" : record.state === "cancelled" ? "gray" : "red"}`}>{recovery ? "↻" : record.state === "cancelled" ? "×" : "!"}</span>
      <div><h3>{title}</h3><p className="muted">{detail}</p>
        {record.errors.map((e, i) => <div key={i} className="mono faint selectable err-line">{e}</div>)}</div>
    </div>
  );
}

function ok(e: TranscriptEntry) { return e.exitCode === 0 && !e.failure; }
function status(e: TranscriptEntry) {
  const d = e.duration < 1 ? `${Math.round(e.duration * 1000)} ms` : `${e.duration.toFixed(1)} s`;
  return e.exitCode !== undefined && !e.failure ? `exit ${e.exitCode} · ${d}` : `stopped · ${d}`;
}
function transcriptText(entries: TranscriptEntry[]) {
  return entries.map((e) => `$ ${e.command}\n  ${status(e)}\n${e.output}`).join("\n\n");
}
