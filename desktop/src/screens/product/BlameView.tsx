// Show Authors (research feature #22): every line of a file with the commit that last changed it. Runs of lines
// from the same commit share one label and band, so a file reads as the history that made it.
import { useEffect, useMemo, useState } from "react";
import { Blame, editApi, errorText, Product } from "../../api";
import { ago } from "../format";
import { Linkify } from "../../components/Linkify";

export function BlameView({ product, path, onClose }: { product: Product; path: string; onClose: () => void }) {
  const [blame, setBlame] = useState<Blame>();
  const [error, setError] = useState<string>();
  const [hover, setHover] = useState<number | null>();
  useEffect(() => {
    setBlame(undefined); setError(undefined);
    editApi.blame(product.id, path).then(setBlame, (e) => setError(errorText(e)));
  }, [product.id, path]);

  // Consecutive lines from the same commit form a run; runs alternate bands.
  const rows = useMemo(() => {
    let band = 0;
    return (blame?.lines ?? []).map((l, i, all) => {
      const first = i === 0 || all[i - 1].revision !== l.revision;
      if (first && i > 0) band = 1 - band;
      return { ...l, first, band, n: i + 1 };
    });
  }, [blame]);
  const authors = useMemo(() => new Set((blame?.lines ?? []).map((l) => l.author).filter(Boolean)).size, [blame]);
  const local = blame?.lines.filter((l) => l.revision == null).length ?? 0;

  return (
    <div className="qe blame">
      <div className="qe-bar">
        <span className="qe-path">{product.slug} / <b>{path}</b></span>
        <span className="acts"><button className="btn sm" onClick={onClose}>Close</button></span>
      </div>
      <div className="reach">
        {blame ? <span>{blame.lines.length} lines · {authors} {authors === 1 ? "author" : "authors"}{local ? ` · ${local} ${local === 1 ? "line" : "lines"} not committed yet` : ""}. Hover a commit to see its message.</span>
          : !error && <span><span className="spinner" /> Reading who changed each line (svn blame)…</span>}
      </div>
      {error && <div className="qe-msg"><p className="selectable" style={{ color: "var(--red)" }}>{error}</p></div>}
      {blame && (
        <div className="bl-body">
          {rows.map((r) => {
            const message = r.revision != null ? blame.messages[String(r.revision)] : undefined;
            return (
              <div key={r.n} className={`bl-row band${r.band} ${r.revision == null ? "local" : ""} ${hover === r.revision && r.revision != null ? "hot" : ""}`}
                onMouseEnter={() => setHover(r.revision)} onMouseLeave={() => setHover(null)}
                title={r.revision != null ? `r${r.revision} · ${r.author ?? "unknown"}${message ? `\n${message}` : ""}` : "Changed in the working copy; not committed yet"}>
                <span className="bl-who">{r.first && (r.revision != null
                  ? <><b>r{r.revision}</b> {r.author ?? "unknown"} <span className="faint">{r.date ? ago(new Date(r.date)) : ""}</span></>
                  : <span className="bl-local">Not committed</span>)}</span>
                <span className="bl-n">{r.n}</span>
                <code className="bl-code">{r.text || " "}</code>
              </div>
            );
          })}
        </div>
      )}
      {blame && hover != null && blame.messages[String(hover)] && (
        <div className="qe-status bl-msg"><b>r{hover}</b> <span><Linkify text={blame.messages[String(hover)]} github={product.githubRepositoryURL} /></span></div>
      )}
    </div>
  );
}
