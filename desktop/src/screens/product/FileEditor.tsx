// Edit a file in the working copy (design-preview/edit-file.html): CodeMirror 6 in the app's colours, the language
// picked from the file name, changed lines marked against the last committed version, problems while typing, and
// Review & Commit to trunk. Loaded only when a file is opened (React.lazy), so the rest of the app stays small.
import { useEffect, useMemo, useRef, useState } from "react";
import { EditorView, basicSetup } from "codemirror";
import { Compartment, EditorState, RangeSet, StateField } from "@codemirror/state";
import { gutter, GutterMarker, keymap } from "@codemirror/view";
import { HighlightStyle, indentUnit, LanguageDescription, LanguageSupport, StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import type { StreamParser } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { indentWithTab } from "@codemirror/commands";
import { Diagnostic, forEachDiagnostic, linter, lintGutter } from "@codemirror/lint";
import { tags as t } from "@lezer/highlight";
import { EditableFile, editApi, errorText, Product } from "../../api";

// ---- WordPress readme.txt and gettext (.pot/.po) ----
const readmeParser: StreamParser<{ header: boolean }> = {
  name: "readme",
  startState: () => ({ header: true }),
  token(stream, state) {
    if (stream.sol()) {
      if (stream.match(/^\s*$/)) { state.header = false; return null; }
      if (stream.match(/^===.*===\s*$/)) return "heading1";
      if (stream.match(/^==.*==\s*$/)) { state.header = false; return "heading2"; }
      if (stream.match(/^=.*=\s*$/)) return "heading3";
      if (state.header && stream.match(/^[A-Z][A-Za-z ]+:/)) return "propertyName";
      if (stream.match(/^\s*(\*|\d+\.)\s/)) return "list";
    }
    if (stream.match(/\*\*[^*]+\*\*/)) return "strong";
    if (stream.match(/`[^`]+`/)) return "monospace";
    if (stream.match(/https?:\/\/\S+/)) return "link";
    if (stream.match(/\d+(\.\d+)+/)) return "number";
    stream.next();
    return null;
  },
  tokenTable: { heading1: t.heading1, heading2: t.heading2, heading3: t.heading3, list: t.list, strong: t.strong, monospace: t.monospace, link: t.link },
};
const gettextParser: StreamParser<unknown> = {
  name: "gettext",
  token(stream) {
    if (stream.sol() && stream.match(/^#.*/)) return "comment";
    if (stream.match(/^(msgid_plural|msgid|msgstr|msgctxt)(\[\d+\])?/)) return "keyword";
    if (stream.match(/"(?:[^"\\]|\\.)*"/)) return "string";
    stream.next();
    return null;
  },
};

async function languageFor(path: string): Promise<{ label: string; support: LanguageSupport | [] }> {
  const name = path.split("/").pop() ?? path;
  const lower = name.toLowerCase();
  if (lower === "readme.txt") return { label: "readme.txt", support: new LanguageSupport(StreamLanguage.define(readmeParser)) };
  if (/\.(pot|po)$/.test(lower)) return { label: "Translation template", support: new LanguageSupport(StreamLanguage.define(gettextParser)) };
  const desc = LanguageDescription.matchFilename(languages, lower === ".htaccess" ? "x.properties" : name);
  if (!desc) return { label: "Plain text", support: [] };
  try { return { label: lower === ".htaccess" ? ".htaccess" : desc.name, support: await desc.load() }; }
  catch { return { label: "Plain text", support: [] }; }
}

// The review diff's palette (extra.css .hl-*), so the editor and the diff colour code the same way.
const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword], class: "hl-k" },
  { tag: [t.string, t.special(t.string), t.regexp, t.attributeValue], class: "hl-s" },
  { tag: [t.number, t.bool, t.null, t.atom], class: "hl-n" },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment, t.meta], class: "hl-c" },
  { tag: [t.variableName, t.propertyName, t.attributeName, t.labelName, t.list, t.monospace], class: "hl-v" },
  { tag: [t.typeName, t.className, t.namespace, t.tagName], class: "hl-t" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], class: "hl-f" },
  { tag: [t.heading, t.heading1, t.heading2, t.heading3, t.strong], class: "hl-h" },
  { tag: [t.link, t.url], class: "hl-l" },
]);

// ---- Changed lines against the last committed version ----
class Mark extends GutterMarker {
  constructor(readonly kind: string) { super(); }
  toDOM() { const d = document.createElement("div"); d.className = `chg-${this.kind}`; return d; }
}
const MARKS: Record<string, Mark> = { mod: new Mark("mod"), add: new Mark("add"), del: new Mark("del") };

export function diffLines(a: string[], b: string[]) {
  const n = a.length, m = b.length;
  // Long files: compare the changed middle only, so typing stays fast.
  let lead = 0;
  while (lead < n && lead < m && a[lead] === b[lead]) lead++;
  let tail = 0;
  while (tail < n - lead && tail < m - lead && a[n - 1 - tail] === b[m - 1 - tail]) tail++;
  const aa = a.slice(lead, n - tail), bb = b.slice(lead, m - tail);
  const out = new Array<string>(m).fill("");
  let changed = 0, added = 0, removed = 0;
  if (aa.length * bb.length > 4_000_000) {
    bb.forEach((_, k) => (out[lead + k] = "mod"));
    return { out, changed: Math.min(aa.length, bb.length), added: Math.max(0, bb.length - aa.length), removed: Math.max(0, aa.length - bb.length) };
  }
  const N = aa.length, M = bb.length, dp = Array.from({ length: N + 1 }, () => new Int32Array(M + 1));
  for (let i = N - 1; i >= 0; i--) for (let j = M - 1; j >= 0; j--) dp[i][j] = aa[i] === bb[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  let i = 0, j = 0;
  while (i < N || j < M) {
    if (i < N && j < M && aa[i] === bb[j]) { i++; j++; continue; }
    let dels = 0;
    const adds: number[] = [];
    while (i < N && (j >= M || dp[i + 1][j] >= dp[i][j + 1]) && !(j < M && aa[i] === bb[j])) { i++; dels++; }
    while (j < M && (i >= N || dp[i][j + 1] > dp[i + 1][j])) { adds.push(j); j++; }
    const pair = Math.min(dels, adds.length);
    adds.forEach((k, x) => (out[lead + k] = x < pair ? "mod" : "add"));
    changed += pair; added += adds.length - pair; removed += dels - pair;
    if (dels > pair) { const at = lead + Math.max(0, j - 1); out[at] = out[at] || "del"; }
    if (!dels && !adds.length) { i++; j++; }
  }
  return { out, changed, added, removed };
}

function changeTracking(base: string) {
  const lines = base.split("\n");
  const field = StateField.define({
    create: (s) => diffLines(lines, s.doc.toString().split("\n")),
    update: (v, tr) => (tr.docChanged ? diffLines(lines, tr.state.doc.toString().split("\n")) : v),
  });
  const marks = gutter({
    class: "chg-gutter",
    markers: (view) => {
      const { out } = view.state.field(field);
      const ranges = out.flatMap((k, idx) => (k && idx < view.state.doc.lines ? [MARKS[k].range(view.state.doc.line(idx + 1).from)] : []));
      return RangeSet.of(ranges, true);
    },
  });
  return { field, extensions: [field, marks] };
}

// ---- Problems while typing ----
function problems(path: string) {
  const lower = path.toLowerCase();
  return linter((view) => {
    const text = view.state.doc.toString();
    const found: Diagnostic[] = [];
    if (lower.endsWith(".json")) {
      try { JSON.parse(text); } catch (e) {
        const at = Math.min(Number((String((e as Error).message).match(/position (\d+)/) ?? [])[1] ?? 0), text.length);
        found.push({ from: at, to: Math.min(at + 1, text.length), severity: "error", message: `This isn't valid JSON: ${String((e as Error).message).replace(/ in JSON at position.*$/, "")}.` });
      }
    }
    if (lower.endsWith("readme.txt")) {
      if (!/^Stable tag:/im.test(text)) found.push({ from: 0, to: Math.max(0, text.indexOf("\n")), severity: "error", message: "readme.txt has no “Stable tag:” line. WordPress.org needs it to know which version sites get." });
      const tested = text.match(/^Tested up to:[ \t]*(.*)$/im);
      if (tested && !/^\d+\.\d+(\.\d+)?$/.test(tested[1].trim())) {
        const from = text.indexOf(tested[0]);
        found.push({ from, to: from + tested[0].length, severity: "warning", message: "“Tested up to” should be a WordPress version, like 7.1." });
      }
    }
    if (/\.(pot|po)$/.test(lower)) {
      const missing = /^msgid ".+"\n(?!msgid_plural|msgstr)/gm;
      let x: RegExpExecArray | null;
      while ((x = missing.exec(text))) found.push({ from: x.index, to: x.index + x[0].length - 1, severity: "warning", message: "This msgid has no msgstr." });
    }
    return found;
  });
}

type Status = { changes: string; dirty: boolean; line: number; col: number; issues: Diagnostic[] };

export interface EditorProps {
  product: Product;
  path: string;
  onClose: () => void;
  /** Saves, then opens Review & Commit. */
  onReview: (path: string) => void;
  onNewRelease?: () => void;
  onReadmeUpdate?: () => void;
  onResolve?: () => void;
  onReveal: () => void;
}

export default function FileEditor({ product, path, onClose, onReview, onNewRelease, onReadmeUpdate, onResolve, onReveal }: EditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | undefined>(undefined);
  const saved = useRef("");
  const [file, setFile] = useState<EditableFile>();
  const [error, setError] = useState<string>();
  const [label, setLabel] = useState("");
  const [status, setStatus] = useState<Status>({ changes: "No changes", dirty: false, line: 1, col: 1, issues: [] });
  const [wrapOn, setWrapOn] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  const [leaving, setLeaving] = useState(false);
  const wrap = useMemo(() => new Compartment(), []);
  const prose = /(readme\.txt|\.md|\.txt)$/i.test(path);

  useEffect(() => {
    let live = true;
    setFile(undefined); setError(undefined);
    editApi.read(product.id, path).then(async (f) => {
      const { label, support } = await languageFor(path);
      if (!live || !host.current) return;
      setFile(f); setLabel(label); setWrapOn(prose);
      saved.current = f.text;
      const tracking = changeTracking(f.base ?? "");
      const tabs = /^\t/m.test(f.text) || !/^ {2}/m.test(f.text);
      const report = (s: EditorState) => {
        const { changed, added, removed } = s.field(tracking.field);
        const parts = [changed && `${changed} changed`, added && `${added} added`, removed && `${removed} removed`].filter(Boolean);
        const head = s.selection.main.head, line = s.doc.lineAt(head);
        const issues: Diagnostic[] = [];
        forEachDiagnostic(s, (d) => issues.push(d));
        setStatus({ changes: parts.length ? parts.join(", ") : "No changes", dirty: s.doc.toString() !== saved.current, line: line.number, col: head - line.from + 1, issues });
      };
      const state = EditorState.create({
        doc: f.text,
        extensions: [
          basicSetup, keymap.of([indentWithTab]), tracking.extensions, lintGutter(), support,
          syntaxHighlighting(highlight), indentUnit.of(tabs ? "\t" : "  "), EditorState.tabSize.of(4),
          EditorState.readOnly.of(!!f.readOnly), EditorView.editable.of(!f.readOnly),
          wrap.of(prose ? EditorView.lineWrapping : []), problems(path),
          EditorView.updateListener.of((u) => { if (u.docChanged || u.selectionSet || u.transactions.some((tr) => tr.effects.length)) report(u.state); }),
        ],
      });
      view.current?.destroy();
      view.current = new EditorView({ state, parent: host.current });
      report(state);
      if (!f.readOnly) view.current.focus();
    }, (e) => live && setError(errorText(e)));
    return () => { live = false; view.current?.destroy(); view.current = undefined; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product.id, path]);

  async function save(): Promise<boolean> {
    const v = view.current;
    if (!v || !file || file.readOnly) return false;
    const text = v.state.doc.toString();
    if (text === saved.current) return true;
    setSaving(true); setSaveError(undefined);
    try {
      await editApi.write(product.id, path, text);
      saved.current = text;
      setStatus((s) => ({ ...s, dirty: false }));
      return true;
    } catch (e) { setSaveError(errorText(e)); return false; }
    finally { setSaving(false); }
  }
  const discard = () => { const v = view.current; if (v) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: saved.current } }); };
  const close = () => (status.dirty ? setLeaving(true) : onClose());
  const review = async () => { if (await save()) onReview(path); };

  // ⌘S saves; Escape closes (asking first when there are unsaved changes).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); save(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const reach = file?.readOnly ? (
    <div className="reach"><span className="node">read-only</span><span className="sep" /><span className="ell">{file.readOnly.message}</span></div>
  ) : (
    <div className="reach"><span className="node">trunk</span><span className="to">→ commit</span><span className="sep" />
      <span>Sites keep getting <span className="node live">{file?.stableTag ?? "the Stable tag"}</span> (the Stable tag)</span></div>
  );
  const fix = file?.readOnly && (
    file.readOnly.kind === "stableTrunk" && onNewRelease ? <button className="btn sm blue" onClick={onNewRelease}>New Release…</button>
      : file.readOnly.kind === "tag" && onReadmeUpdate ? <button className="btn sm blue" onClick={onReadmeUpdate}>Update Readme &amp; Assets…</button>
      : file.readOnly.kind === "conflict" && onResolve ? <button className="btn sm blue" onClick={onResolve}>Resolve…</button> : null
  );

  return (
    <div className="qe">
      <div className="qe-bar">
        {status.dirty && <span className="qe-dot" title="Unsaved changes" />}
        <span className="qe-path">{product.slug} / <b>{path}</b></span>
        <span className="acts">
          {file && <button className={`btn sm ${wrapOn ? "on" : ""}`} title="Wrap long lines" onClick={() => {
            const on = !wrapOn; setWrapOn(on); view.current?.dispatch({ effects: wrap.reconfigure(on ? EditorView.lineWrapping : []) });
          }}>Wrap</button>}
          {file && !file.readOnly && <button className="btn sm" disabled={!status.dirty} onClick={discard}>Discard Changes</button>}
          <button className="btn sm" onClick={close}>Close</button>
          {fix}
          {file && !file.readOnly && <button className="btn sm blue" disabled={saving || status.changes === "No changes" || status.issues.some((d) => d.severity === "error")}
            title={status.issues.some((d) => d.severity === "error") ? "Fix the problems listed under the editor first" : "Save, then review the change and commit it to trunk"} onClick={review}>Review &amp; Commit…</button>}
        </span>
      </div>
      {file && reach}
      {error ? (
        <div className="qe-msg"><p className="selectable">{error}</p><button className="btn sm" onClick={onReveal}>Show in Finder</button></div>
      ) : !file && <div className="qe-msg"><span className="spinner" /> Opening {path}…</div>}
      <div className="cm-host" ref={host} hidden={!file} />
      {status.issues.length > 0 && (
        <div className="qe-lint">{status.issues.map((d, i) => (
          <div key={i} className={d.severity}><span>{d.severity === "error" ? "●" : "▲"}</span> Line {view.current?.state.doc.lineAt(d.from).number}: {d.message}</div>
        ))}</div>
      )}
      {saveError && <div className="qe-lint"><div className="error"><span>●</span> {saveError}</div></div>}
      {file && (
        <div className="qe-status">
          <span className={status.changes === "No changes" ? "" : "chg"}>{status.changes}</span>
          {status.dirty && <span>Not saved · ⌘S saves to the working copy</span>}
          <span className="right"><span>{label}</span><span>{/^\t/m.test(file.text) || !/^ {2}/m.test(file.text) ? "Tabs" : "2 spaces"}</span><span>UTF-8 · {file.crlf ? "CRLF" : "LF"}</span><span>Ln {status.line}, Col {status.col}</span></span>
        </div>
      )}
      {leaving && (
        <div className="scrim" onClick={() => setLeaving(false)}>
          <div className="card sheet" onClick={(e) => e.stopPropagation()}>
            <h3>Save changes to {path}?</h3>
            <p className="muted">They are saved to the working copy only. Nothing is committed.</p>
            <div className="actions">
              <button className="btn" onClick={() => { setLeaving(false); onClose(); }}>Discard</button>
              <button className="btn" onClick={() => setLeaving(false)}>Cancel</button>
              <button className="btn blue" onClick={async () => { if (await save()) { setLeaving(false); onClose(); } }}>Save</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
