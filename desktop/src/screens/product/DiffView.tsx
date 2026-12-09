import { useEffect, useState } from "react";

// A unified svn diff shown inline or side by side, file by file (Activity and Files tabs).

export interface DiffLine { kind: "hunk" | "add" | "del" | "ctx" | "note"; old?: number; new?: number; text: string }
export interface DiffFile { path: string; lines: DiffLine[]; added: number; removed: number }

/** Splits `svn diff` output into files; property changes and binary notices become notes. */
export function parseDiff(text: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | undefined;
  let oldNo = 0, newNo = 0, inProps = false;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\r$/, "");
    const index = /^Index: (.*)$/.exec(line);
    if (index) { file = { path: index[1], lines: [], added: 0, removed: 0 }; files.push(file); inProps = false; continue; }
    if (!file) continue;
    if (/^={20,}$/.test(line) || /^(---|\+\+\+) /.test(line)) continue;
    if (line.startsWith("Property changes on:")) { inProps = true; file.lines.push({ kind: "note", text: "Property changes" }); continue; }
    if (line.startsWith("Cannot display:")) { file.lines.push({ kind: "note", text: "Binary file — not shown" }); continue; }
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (hunk) { oldNo = +hunk[1]; newNo = +hunk[2]; inProps = false; file.lines.push({ kind: "hunk", text: line }); continue; }
    if (inProps) { if (line.trim() && !/^_+$/.test(line)) file.lines.push({ kind: "note", text: line.trim() }); continue; }
    if (line.startsWith("+")) { file.lines.push({ kind: "add", new: newNo++, text: line.slice(1) }); file.added++; }
    else if (line.startsWith("-")) { file.lines.push({ kind: "del", old: oldNo++, text: line.slice(1) }); file.removed++; }
    else if (line.startsWith(" ")) file.lines.push({ kind: "ctx", old: oldNo++, new: newNo++, text: line.slice(1) });
    else if (line.startsWith("\\")) file.lines.push({ kind: "note", text: line.slice(2) });
  }
  return files;
}

const MAX_LINES = 1500;

const WRAP_KEY = "rd.diff.wrap", WRAP_EVENT = "rd-diff-wrap";
/** Whether diffs wrap long lines: on unless turned off, remembered, and shared by every diff on screen. */
export function useDiffWrap(): [boolean, (on: boolean) => void] {
  const [wrap, setWrap] = useState(() => localStorage.getItem(WRAP_KEY) !== "off");
  useEffect(() => {
    const sync = () => setWrap(localStorage.getItem(WRAP_KEY) !== "off");
    window.addEventListener(WRAP_EVENT, sync);
    return () => window.removeEventListener(WRAP_EVENT, sync);
  }, []);
  return [wrap, (on) => {
    try { localStorage.setItem(WRAP_KEY, on ? "on" : "off"); } catch { /* not remembered, still switches */ }
    setWrap(on);
    window.dispatchEvent(new Event(WRAP_EVENT));
  }];
}

/** The Wrap button beside Inline / Split (design-preview/files-delete-and-wrap.html, B). */
export function WrapToggle() {
  const [wrap, setWrap] = useDiffWrap();
  return (
    <button className={`wrap-btn${wrap ? " on" : ""}`} aria-pressed={wrap} title={wrap ? "Long lines wrap. Turn off to scroll sideways." : "Wrap long lines"} onClick={() => setWrap(!wrap)}>
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden><path d="M2 4h12M2 8h9a2.5 2.5 0 010 5H8m0 0l2-2m-2 2l2 2M2 12h3" /></svg>Wrap
    </button>
  );
}

/** `title` replaces the path svn printed (absolute for local files). */
export function DiffView({ file, split, title }: { file: DiffFile; split?: boolean; title?: string }) {
  const [wrap] = useDiffWrap();
  const mode = wrap ? "wrap" : "nowrap";
  const lines = file.lines.slice(0, MAX_LINES);
  const more = file.lines.length - lines.length;
  const head = (
    <div className="fh"><span className="mono ell" style={{ flex: 1 }}>{title ?? file.path}</span>
      <span className="ln"><span className="a">+{file.added}</span> <span className="d">−{file.removed}</span></span></div>
  );
  if (!split) {
    return (
      <div className={`diff ${mode}`}>{head}
        <div className="body"><div className="inner">
          {lines.map((l, i) => l.kind === "hunk" || l.kind === "note"
            ? <div key={i} className="hk">{l.text}</div>
            : <div key={i} className={`l ${l.kind}`}><span>{l.old ?? ""}</span><span>{l.new ?? ""}</span><code>{l.text}</code></div>)}
          {more > 0 && <div className="hk">… {more} more lines</div>}
        </div></div>
      </div>
    );
  }
  // Side by side: deletions on the left, additions on the right, paired in order.
  const rows: { left?: DiffLine; right?: DiffLine; note?: string }[] = [];
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    if (l.kind === "hunk" || l.kind === "note") { rows.push({ note: l.text }); i++; continue; }
    if (l.kind === "ctx") { rows.push({ left: l, right: l }); i++; continue; }
    const dels: DiffLine[] = [], adds: DiffLine[] = [];
    while (i < lines.length && lines[i].kind === "del") dels.push(lines[i++]);
    while (i < lines.length && lines[i].kind === "add") adds.push(lines[i++]);
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) rows.push({ left: dels[k], right: adds[k] });
  }
  const cell = (l: DiffLine | undefined, side: "old" | "new") => l
    ? <div className={`l ${l.kind}`}><span>{side === "old" ? l.old ?? "" : l.new ?? ""}</span><code>{l.text}</code></div>
    : <div className="l"><span /><code /></div>;
  return (
    <div className={`diff split2 ${mode}`}>{head}
      <div className="body"><div className="inner">
        {rows.map((r, i) => r.note != null
          ? <div key={i} className="hk">{r.note}</div>
          : <div key={i} className="rows">{cell(r.left, "old")}{cell(r.right, "new")}</div>)}
        {more > 0 && <div className="hk">… {more} more lines</div>}
      </div></div>
    </div>
  );
}
