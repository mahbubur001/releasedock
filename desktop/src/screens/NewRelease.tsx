import { useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { dropsClaimed, overSidebar } from "../components/dropGuard";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  AssetImage, errorText, needsCredentials, PipelineEvent, PreviewChange, Product, productTabs, ReleaseKind, ReleaseMode, ReleaseRecord, ReleaseRow,
  releases, ReviewDetails, swiftDate, UiTestRelease,
} from "../api";
import { ProductIcon } from "../components/ProductIcon";
import { shortName } from "../components/Sidebar";
import { ago, stateLabel, stateTone } from "./format";
import type { RestoreRequest } from "./RestoreBump";

/** Swift `CommitMessageTemplate.presets` and its defaults. */
const TEMPLATES = ["Release {name} {version}", "Release {version}", "Tagging version {version}", "Update to {version}"];
const DEFAULT_VERSION_TEMPLATE = "Release {name} {version}";
const DEFAULT_README_TEMPLATE = "Update readme for {name} {version}";

type Stage = "package" | "running" | "review" | "publishing" | "done";

/** Swift `run`: a missing password opens the sheet; a rejected one also says so, verbatim. */
function credentialsError(e: unknown): string | undefined {
  const text = errorText(e);
  return /authentication (failed|required)/i.test(text) ? "WordPress.org rejected the SVN credentials. Nothing was committed." : undefined;
}

const IS_MAC = typeof navigator !== "undefined" && /Mac/.test(navigator.platform || navigator.userAgent);

/** States after which a commit may have reached the server (Swift `mayHaveCommitted`). */
const MAY_HAVE_COMMITTED = ["publishing", "verifying", "recoveryRequired"];
const TERMINAL = ["completed", "failed", "cancelled"];

interface Props {
  products: Product[];
  /** For “Used Before” templates (Swift `recentCommitTemplates`). */
  releaseRows: ReleaseRow[];
  /** False while another section is shown: the release stays as it is (Swift keeps it in AppModel). */
  visible: boolean;
  /** The product New Release was opened for; applied only while no release is under way. */
  requestedProductId?: string;
  /** "readmeUpdate" opens New Release with Readme & Assets Update chosen (product screen's Update Readme…). */
  requestedKind?: ReleaseKind;
  /** A release to continue, from Overview or History (Swift `resume`). */
  resumeId?: string;
  onResumeTaken?: () => void;
  /** A package from Overview (Swift `pendingSource`). */
  pendingSource?: string;
  onPendingTaken?: () => void;
  svnInstalled: boolean;
  onChanged: () => void;
  onViewHistory?: () => void;
  /** Debug builds: run (and maybe publish) this release automatically. */
  autoRun?: UiTestRelease;
  /** A restore started from the product page: exported, checked, then reviewed here. */
  restore?: RestoreRequest;
  /** Called once the restore has started, so it is not started again on a later visit. */
  onRestoreTaken?: () => void;
  /** Opens Bump Version for a folder source; `onBumped` is called with the folder afterwards. */
  onBump?: (product: Product, folder: string, onBumped: () => void) => void;
}

/** Package → Checks → Review → Publish, on the Rust release pipeline. */
export function NewRelease(props: Props) {
  const { products, releaseRows, visible, requestedProductId, requestedKind, resumeId, onResumeTaken, pendingSource, onPendingTaken, svnInstalled, onChanged, autoRun, restore, onRestoreTaken, onBump } = props;
  const [busyAlert, setBusyAlert] = useState(false);
  const [productId, setProductId] = useState(requestedProductId ?? products[0]?.id);
  const product = products.find((p) => p.id === productId);
  const [kind, setKind] = useState<ReleaseKind>("version");
  // Swift `effectiveMode`: the product's mode unless the user picked another one.
  const [modeOverride, setModeOverride] = useState<ReleaseMode>();
  const mode: ReleaseMode = modeOverride ?? product?.releaseMode ?? "assisted";
  const [template, setTemplate] = useState(product?.commitMessageTemplate ?? "");
  const [templateProblem, setTemplateProblem] = useState<string | null>(null);
  const [source, setSource] = useState<{ path: string; kind: "zip" | "folder" }>();
  const [dropping, setDropping] = useState(false);
  const [stage, setStage] = useState<Stage>("package");
  const [log, setLog] = useState<PipelineEvent[]>([]);
  const [record, setRecord] = useState<ReleaseRecord>();
  const [error, setError] = useState<string>();
  const [askCredentials, setAskCredentials] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [runningTitle, setRunningTitle] = useState("Checking the release…");

  useEffect(() => { if (!productId && products[0]) setProductId(products[0].id); }, [products, productId]);
  useEffect(() => { if (product?.type !== "plugin") setKind("version"); }, [product]);
  // Swift: the requested product applies only while no release is under way.
  useEffect(() => { if (requestedProductId && !record && stage === "package") setProductId(requestedProductId); }, [requestedProductId]);
  useEffect(() => { if (requestedKind && !record && stage === "package") setKind(requestedKind); }, [requestedKind, requestedProductId]);
  // A product's remembered template (Swift `reset`/product change).
  useEffect(() => { if (!record) setTemplate(product?.commitMessageTemplate ?? ""); }, [productId]);
  useEffect(() => {
    let current = true;
    releases.templateProblem(template).then((p) => { if (current) setTemplateProblem(p); }, () => {});
    return () => { current = false; };
  }, [template]);

  // Progress from the pipeline.
  useEffect(() => {
    const off = listen<PipelineEvent>("pipeline-event", (e) => setLog((l) => [...l, e.payload]));
    return () => { off.then((f) => f()); };
  }, []);

  // Drag a ZIP or folder onto the window — only while this screen is shown.
  useEffect(() => {
    const off = getCurrentWebview().onDragDropEvent(async (event) => {
      if (stage !== "package" || !visible || dropsClaimed() || (event.payload.type === "drop" && overSidebar(event.payload.position))) return;
      if (event.payload.type === "over" || event.payload.type === "enter") setDropping(true);
      else if (event.payload.type === "leave") setDropping(false);
      else if (event.payload.type === "drop") {
        setDropping(false);
        const path = event.payload.paths[0];
        if (path) await chooseSource(path);
      }
    });
    return () => { off.then((f) => f()); };
  }, [stage, visible]);

  // Swift `takePendingSource`: a finished release is cleared; one under way is never replaced.
  useEffect(() => {
    if (!pendingSource) return;
    onPendingTaken?.();
    if (record && TERMINAL.includes(record.state)) reset();
    else if (record || stage === "running" || stage === "publishing") { setBusyAlert(true); return; }
    if (requestedProductId) setProductId(requestedProductId);
    chooseSource(pendingSource);
  }, [pendingSource]);

  // Continue a release from Overview or History (Swift `resume`).
  useEffect(() => {
    if (!resumeId) return;
    onResumeTaken?.();
    if (record?.id === resumeId) return;
    if (record && !TERMINAL.includes(record.state)) { setBusyAlert(true); return; }
    releases.get(resumeId).then((r) => {
      if (!r) return;
      show(r);
      setProductId(r.productID);
      const path = r.source?.folder?.path ?? r.source?.zip?.path;
      if (path) setSource({ path, kind: r.source?.zip ? "zip" : "folder" });
    }, (e) => setError(errorText(e)));
  }, [resumeId]);

  // Debug builds: run the requested release once the product list is loaded.
  // A ref, not state: React's development mode runs effects twice on mount.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoRun || autoStarted.current || !product) return;
    autoStarted.current = true;
    releases.sourceKind(autoRun.sourcePath).then((kind) => {
      if (!kind) return setError(`Test source not found: ${autoRun.sourcePath}`);
      setModeOverride(autoRun.mode);
      setSource({ path: autoRun.sourcePath, kind });
      prepare({ path: autoRun.sourcePath, kind }, autoRun.mode).then((r) => { if (r && autoRun.publish) publish(r); });
    });
  }, [autoRun, product]);

  // A restore from the product page runs once, like Swift's prepareRestore. A ref, as above.
  const restoreStarted = useRef(false);
  useEffect(() => {
    if (!restore || restoreStarted.current) return;
    restoreStarted.current = true;
    onRestoreTaken?.();
    setModeOverride(restore.mode);
    setProductId(restore.productId);
    setStage("running"); setLog([]); setError(undefined); setRecord(undefined);
    setRunningTitle(`Exporting ${restore.oldVersion} from the repository`);
    releases.prepareRestore(restore).then((result) => {
      show(result);
      const exported = result.source?.folder?.path ?? result.source?.zip?.path;
      if (exported) setSource({ path: exported, kind: result.source?.zip ? "zip" : "folder" });
    }, (e) => {
      setError(errorText(e));
      setStage("package");
    }).finally(() => { setRunningTitle("Checking the release…"); onChanged(); });
  }, [restore]);

  function show(result: ReleaseRecord) {
    setRecord(result);
    // Swift shows a finished dry run as a full review, with nothing to publish.
    const reviewable = result.state === "previewed" || result.state === "approved" || (result.state === "completed" && result.mode === "dryRun");
    setStage(reviewable ? "review" : "done");
  }

  async function chooseSource(path: string) {
    const kind = await releases.sourceKind(path);
    if (kind) { setSource({ path, kind }); setError(undefined); }
    else setError("Drop a ZIP file or a folder.");
  }

  async function pick(zip: boolean) {
    const path = await open(zip ? { filters: [{ name: "ZIP package", extensions: ["zip"] }] } : { directory: true });
    if (typeof path === "string") await chooseSource(path);
  }

  async function prepare(chosen = source, chosenMode = mode): Promise<ReleaseRecord | undefined> {
    if (!product || !chosen) return;
    setStage("running"); setLog([]); setError(undefined); setRecord(undefined);
    try {
      const result = await releases.prepare({ productId: product.id, sourcePath: chosen.path, mode: chosenMode, kind, commitTemplate: template || undefined });
      show(result);
      return result;
    } catch (e) {
      if (needsCredentials(e)) { setAskCredentials(true); setError(credentialsError(e)); } else setError(errorText(e));
      setStage("package");
    } finally {
      onChanged();
    }
  }

  async function publish(target = record, automatic = false) {
    if (!target || stage === "publishing") return;
    setConfirmPublish(false);
    setStage("publishing"); setError(undefined);
    try {
      show(await releases.approveAndPublish(target.id, automatic));
    } catch (e) {
      if (needsCredentials(e)) { setAskCredentials(true); setError(credentialsError(e)); } else setError(errorText(e));
      // The record decides what comes next (it may now need recovery).
      const latest = await releases.get(target.id).catch(() => null);
      if (latest) show(latest); else setStage("review");
    } finally {
      onChanged();
    }
  }

  async function cancel() {
    if (!record) return;
    try { setRecord(await releases.cancel(record.id)); } catch (e) { setError(errorText(e)); return; }
    setStage("package"); setRecord(undefined); onChanged();
  }

  /** Swift `canGoBack`: not once publishing may have started, and not for restores. */
  const canGoBack = !!record && !!source && !record.restoresVersion && stage !== "running" && stage !== "publishing"
    && (TERMINAL.includes(record.state) ? record.state !== "completed" || record.mode === "dryRun" : !MAY_HAVE_COMMITTED.includes(record.state));

  /** Swift `backToPackage`: cancels an unfinished release first, which restores the working copy. */
  async function backToPackage(): Promise<boolean> {
    if (!canGoBack || !record) return false;
    if (!TERMINAL.includes(record.state)) {
      try {
        const cancelled = await releases.cancel(record.id);
        if (cancelled.state !== "cancelled") { setRecord(cancelled); return false; }
      } catch (e) { setError(errorText(e)); return false; }
    }
    setRecord(undefined); setLog([]); setError(undefined); setStage("package"); onChanged();
    return true;
  }

  async function checkAgain() {
    if (await backToPackage()) await prepare();
  }

  async function revertAndCheckAgain() {
    const id = record?.productID ?? product?.id;
    if (!id) return;
    setStage("running"); setRunningTitle("Backing up and reverting the working copy");
    try {
      await productTabs.revert(id);
    } catch (e) {
      setRunningTitle("Checking the release…");
      setStage("done");
      setError(`Could not revert the working copy: ${errorText(e)}`);
      return;
    }
    setRunningTitle("Checking the release…");
    await checkAgain();
  }

  async function recover() {
    if (!record) return;
    setStage("running"); setRunningTitle("Inspecting the repository");
    try { show(await releases.recover(record.id)); } catch (e) { setError(errorText(e)); setStage("done"); }
    finally { setRunningTitle("Checking the release…"); onChanged(); }
  }

  function reset() {
    setStage("package"); setRecord(undefined); setSource(undefined); setModeOverride(undefined); setError(undefined); setLog([]);
    setTemplate(product?.commitMessageTemplate ?? "");
  }

  const exampleSummary = useMemo(() => {
    const t = template.trim() || (kind === "readmeUpdate" ? "Update readme for {name} {version}" : "Release {name} {version}");
    return t.replaceAll("{name}", product?.name ?? "Plugin").replaceAll("{slug}", product?.slug ?? "plugin")
      .replaceAll("{version}", "1.2.0").replaceAll("{previous}", product?.currentVersion ?? "1.1.0");
  }, [template, kind, product]);

  const defaultTemplate = kind === "readmeUpdate" ? DEFAULT_README_TEMPLATE : DEFAULT_VERSION_TEMPLATE;
  // Swift `recentCommitTemplates`: this product's last five distinct templates, newest first.
  const recentTemplates = useMemo(() => [...new Set(releaseRows
    .filter((r) => r.productId === product?.id && r.commitTemplate)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((r) => r.commitTemplate!))].slice(0, 5), [releaseRows, product?.id]);

  const canStart = !!product && !!source && svnInstalled && !templateProblem;

  return (
    <div className="pad new-release" style={visible ? undefined : { display: "none" }}>
      <Steps stage={stage} />
      {error && <div className="card problem"><b>{stage === "package" ? "Could not prepare the release" : "Something stopped the release"}</b><p className="selectable">{error}</p></div>}

      {stage === "package" && (
        <>
          <div className="h-sec">Product</div>
          <div className="card picker">
            {product && <ProductIcon id={product.id} type={product.type} size={36} />}
            <select value={productId} onChange={(e) => setProductId(e.target.value)}>
              {products.map((p) => <option key={p.id} value={p.id}>{shortName(p.name)}{p.currentVersion ? ` — live ${p.currentVersion}` : ""}</option>)}
            </select>
          </div>
          {product?.type === "plugin" && (
            <>
              <div className="h-sec">Publish</div>
              <div className="cards">
                <Choice on={kind === "version"} title="New Version" detail="Update trunk and create tags/<version>." onClick={() => setKind("version")} />
                <Choice on={kind === "readmeUpdate"} title="Readme & Assets Update" detail={`Change readme.txt${product.assetsPath ? " and /assets" : ""} of the released ${product.currentVersion ?? "version"}, e.g. raise “Tested up to”. Code changes are refused.`} onClick={() => setKind("readmeUpdate")} />
              </div>
            </>
          )}
          <div className="h-sec">Mode</div>
          <div className="cards three">
            <Choice on={mode === "assisted"} title="Assisted" detail="You approve the exact SVN preview before anything is committed." onClick={() => setModeOverride("assisted")} />
            <Choice on={mode === "dryRun"} title="Dry Run" detail="Run every check and build the preview. Never commits." onClick={() => setModeOverride("dryRun")} />
            <Choice on={mode === "automatic"} title="Automatic" detail="Publishes without asking when every condition holds." onClick={() => setModeOverride("automatic")} />
          </div>
          {mode === "automatic" && product && !product.automationEnabled && (
            <p className="hint">ⓘ Automatic publishing is not enabled for this product; you will be asked to confirm.</p>
          )}
          <div className="h-sec">Commit Message</div>
          <div className="template-row">
            <input className="field mono" value={template} placeholder={kind === "readmeUpdate" ? "Update readme for {name} {version}" : "Release {name} {version}"} onChange={(e) => setTemplate(e.target.value)} />
            <select className="field" value="" onChange={(e) => e.target.value && setTemplate(e.target.value === defaultTemplate ? "" : e.target.value)}>
              <option value="">Templates</option>
              <optgroup label="Suggested">
                {[defaultTemplate, ...TEMPLATES.filter((t) => t !== defaultTemplate)].map((t) => <option key={t} value={t}>{t}</option>)}
              </optgroup>
              {recentTemplates.length > 0 && (
                <optgroup label="Used Before">{recentTemplates.map((t) => <option key={"r" + t} value={t}>{t}</option>)}</optgroup>
              )}
            </select>
          </div>
          {templateProblem
            ? <p className="hint problem-text">{templateProblem}</p>
            : <p className="hint">For example “{exampleSummary}”. Tokens: {"{name} {slug} {version} {previous}"}. ReleaseDock adds its release ID on the next line so an interrupted commit can be found.</p>}
          <div className="h-sec">Package</div>
          {source ? (
            <div className="card picker">
              <span className={`tag ${source.kind === "zip" ? "blue" : "gray"}`}>{source.kind === "zip" ? "ZIP" : "Folder"}</span>
              <span className="mono selectable path">{source.path}</span>
              {source.kind === "folder" && product && onBump && kind === "version" && (
                <button className="btn sm" onClick={() => onBump(product, source.path, () => chooseSource(source.path))}>Bump Version…</button>
              )}
              <button className="btn sm" onClick={() => setSource(undefined)}>Change</button>
            </div>
          ) : (
            <div className={`drop ${dropping ? "over" : ""}`}>
              <div><div className="t">Drop a ZIP package or an updated folder</div><div className="s">The source is read-only. Only a cleaned copy is ever published.</div></div>
              <div className="btns">
                <button className="btn" onClick={() => pick(false)}>Choose Folder…</button>
                {product?.localDevelopmentPath && <button className="btn" onClick={() => chooseSource(product.localDevelopmentPath!)}>Use Development Folder</button>}
                <button className="btn blue" onClick={() => pick(true)}>Choose ZIP…</button>
              </div>
            </div>
          )}
          <ActionBar note={source ? "ReleaseDock inspects, compares and validates before showing a preview." : "Choose a package to continue."} symbol="ⓘ">
            <button className="btn blue" disabled={!canStart} onClick={() => prepare()}>{mode === "dryRun" ? "Run Dry Run" : "Inspect & Prepare"}</button>
          </ActionBar>
        </>
      )}

      {(stage === "running" || stage === "publishing") && (
        <>
          <Progress log={log} title={stage === "running" ? runningTitle : "Publishing to WordPress.org…"} />
          <ActionBar note="You can cancel at any time before the commit." symbol="ⓘ" />
        </>
      )}

      {stage === "review" && record && (
        <Review record={record} product={product} canGoBack={canGoBack}
          onBack={backToPackage} onCheckAgain={checkAgain} onCancel={cancel}
          onPublish={() => setConfirmPublish(true)} onPublishAutomatically={() => publish(record, true)} />
      )}

      {stage === "done" && record && record.state === "recoveryRequired" && <Recovery record={record} onInspect={recover} />}
      {stage === "done" && record && (record.state === "failed" || record.state === "cancelled") && (
        <Stopped record={record} canGoBack={canGoBack} onBack={backToPackage} onCheckAgain={checkAgain} onRevert={revertAndCheckAgain} onStartOver={reset} />
      )}
      {stage === "done" && record && !["recoveryRequired", "failed", "cancelled"].includes(record.state) && (
        <Outcome record={record} onAnother={reset} onViewHistory={props.onViewHistory} />
      )}

      {busyAlert && (
        <div className="scrim" onClick={() => setBusyAlert(false)}>
          <div className="card sheet" onClick={(e) => e.stopPropagation()}>
            <h3>A release is in progress</h3>
            <p className="muted">Finish or cancel the current release before opening another package.</p>
            <div className="actions"><button className="btn blue" autoFocus onClick={() => setBusyAlert(false)}>OK</button></div>
          </div>
        </div>
      )}
      {confirmPublish && record && <PublishConfirm record={record} onCancel={() => setConfirmPublish(false)} onPublish={() => publish()} />}
      {askCredentials && product && (
        <Credentials product={product} onClose={() => setAskCredentials(false)}
          onSaved={() => { setAskCredentials(false); setError(undefined); if (record && stage === "review") publish(record); else if (stage === "package") prepare(); }} />
      )}
    </div>
  );
}

function Steps({ stage }: { stage: Stage }) {
  const order: [Stage[], string][] = [[["package"], "Package"], [["running"], "Checks"], [["review"], "Review"], [["publishing", "done"], "Publish"]];
  const current = order.findIndex(([s]) => s.includes(stage));
  return (
    <div className="stepper">
      {order.map(([, label], i) => (
        <div key={label} className={`step ${i < current ? "done" : i === current ? "cur" : ""}`}><span className="n">{i < current ? "✓" : i + 1}</span>{label}</div>
      ))}
    </div>
  );
}

function Choice({ on, title, detail, onClick }: { on: boolean; title: string; detail: string; onClick: () => void }) {
  return (
    <button className={`card choice ${on ? "on" : ""}`} onClick={onClick}>
      <b>{title}</b><span className="muted">{detail}</span>
    </button>
  );
}

/** Swift's ActionBar: a note on the left, the actions on the right. */
function ActionBar({ note, symbol, children }: { note: string; symbol: string; children?: React.ReactNode }) {
  return (
    <div className="actionbar">
      <span className="say">{symbol} {note}</span>
      {children}
    </div>
  );
}

function Progress({ log, title }: { log: PipelineEvent[]; title: string }) {
  return (
    <div className="card">
      <div className="progress-head"><span className="spinner" />{title}</div>
      <ul className="event-log">
        {log.map((e, i) => <li key={i}><span className={`tag ${stateTone(e.state)}`}>{stateLabel[e.state] ?? e.state}</span>{e.message}</li>)}
      </ul>
    </div>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${bytes} bytes`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1000; let unit = 0;
  while (value >= 1000 && unit < units.length - 1) { value /= 1000; unit++; }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** Swift `displayedChanges`: paths inside a copied folder are covered by the copy. */
export function displayedChanges(changes: PreviewChange[]): PreviewChange[] {
  const copies = changes.filter((c) => c.isCopy).map((c) => c.path);
  return changes.filter((c) => !copies.some((copy) => c.path.startsWith(copy + "/")));
}

/** Swift `UnifiedDiff.sections`: the diff split at each `Index:` line, from the first hunk on. */
export function diffSections(text: string): Map<string, string[]> {
  const result = new Map<string, string[]>();
  let current: string | undefined;
  let lines: string[] = [];
  const flush = () => {
    if (current !== undefined) {
      const start = lines.findIndex((l) => l.startsWith("@@"));
      result.set(current, start < 0 ? [] : lines.slice(start));
    }
    lines = [];
  };
  for (const line of text.split("\n")) {
    if (line.startsWith("Index: ")) { flush(); current = line.slice("Index: ".length); }
    else lines.push(line);
  }
  flush();
  return result;
}

function sectionFor(sections: Map<string, string[]>, path: string): string[] | undefined {
  for (const [key, value] of sections) if (key === path || key.endsWith("/" + path)) return value;
  return undefined;
}

function changeLetter(c: PreviewChange): string {
  return c.kind === "added" ? "A" : c.kind === "deleted" ? "D" : c.kind === "replaced" ? "R" : "M";
}

type Lang = "php" | "js" | "css" | "json" | "readme" | undefined;

function langOf(path: string): Lang {
  const ext = path.toLowerCase().split(".").pop() ?? "";
  if (ext === "php") return "php";
  if (["js", "jsx", "ts", "tsx", "mjs", "cjs"].includes(ext)) return "js";
  if (["css", "scss"].includes(ext)) return "css";
  if (ext === "json") return "json";
  if (["txt", "md"].includes(ext)) return "readme";
  return undefined;
}

const KEYWORDS: Partial<Record<NonNullable<Lang>, RegExp>> = {
  php: /^(?:function|return|if|else|elseif|foreach|for|while|class|public|private|protected|static|new|use|namespace|echo|array|null|true|false|const|define|require_once|include_once|extends|implements|try|catch|throw|fn|match)$/i,
  js: /^(?:function|return|if|else|for|while|const|let|var|class|new|import|export|from|default|async|await|null|undefined|true|false|this|try|catch|throw)$/,
};

// Groups: 1 comment, 2 string, 3 number, 4 $variable (PHP) or property (CSS), 5 word.
const CODE_TOKEN = /(\/\/.*$|\/\*.*?\*\/|\/\*.*$|(?<![\w$])#(?![[{]).*$)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\b\d+(?:\.\d+)?\b)|(\$[A-Za-z_]\w*)|([A-Za-z_]\w*)/g;
const CSS_TOKEN = /(\/\*.*?\*\/|\/\*.*$)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|em|rem|%)?)|([a-z-]+)(?=\s*:)()/g;

/** Light, line-by-line colouring for the review diff (research P2 #14). Never changes the text. */
function highlight(code: string, lang: Lang): React.ReactNode {
  if (!lang || code.length > 2000) return code;
  if (lang === "readme") return /^\s*(=+|#+)\s/.test(code) ? <span className="hl-h">{code}</span> : code;
  const token = new RegExp(lang === "css" ? CSS_TOKEN : CODE_TOKEN);
  const out: React.ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (let m = token.exec(code); m; m = token.exec(code)) {
    const [text, comment, str, num, varOrProp, word] = m;
    if (text.length === 0) { token.lastIndex++; continue; }
    if (m.index > last) out.push(code.slice(last, m.index));
    // `#` starts a comment in PHP only.
    const cls = comment && !(lang === "js" && text.startsWith("#")) ? "hl-c"
      : str ? "hl-s" : num ? "hl-n"
      : varOrProp ? (lang === "css" ? "hl-k" : "hl-v")
      : word && KEYWORDS[lang]?.test(word) ? "hl-k" : undefined;
    out.push(cls ? <span key={key++} className={cls}>{text}</span> : text);
    last = m.index + text.length;
  }
  if (last < code.length) out.push(code.slice(last));
  return out;
}

/** The +/−/space prefix stays plain; the rest is coloured. */
function DiffCode({ line, lang }: { line: string; lang: Lang }) {
  return <code>{line.slice(0, 1)}{highlight(line.slice(1), lang)}</code>;
}

function DiffBox({ change, lines }: { change: PreviewChange; lines?: string[] }) {
  let oldLine = 0; let newLine = 0;
  const lang = langOf(change.path);
  const adds = lines?.filter((l) => l.startsWith("+") && !l.startsWith("+++")).length ?? 0;
  const dels = lines?.filter((l) => l.startsWith("-") && !l.startsWith("---")).length ?? 0;
  const letter = changeLetter(change);
  return (
    <div className="diffbox">
      <div className="fh"><span className={`st ${letter === "R" ? "M" : letter}`}><i>{letter}</i></span><b className="mono">{change.path}{change.isDirectory ? "/" : ""}</b>
        <span className="muted" style={{ marginLeft: "auto" }}>{change.isCopy ? "copy of trunk" : lines && lines.length ? `+${adds} −${dels}` : change.isDirectory ? "folder" : ""}</span></div>
      {lines?.map((l, i) => {
        if (l.startsWith("@@")) {
          const m = /@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(l);
          if (m) { oldLine = Number(m[1]); newLine = Number(m[2]); }
          return <div key={i} className="ln hunk"><span /><span /><code>{l}</code></div>;
        }
        if (l.startsWith("+")) return <div key={i} className="ln add"><span /><span>{newLine++}</span><DiffCode line={l} lang={lang} /></div>;
        if (l.startsWith("-")) return <div key={i} className="ln del"><span>{oldLine++}</span><span /><DiffCode line={l} lang={lang} /></div>;
        if (l.startsWith("\\")) return <div key={i} className="ln"><span /><span /><code>{l}</code></div>;
        const row = <div key={i} className="ln"><span>{oldLine}</span><span>{newLine}</span><DiffCode line={l} lang={lang} /></div>;
        oldLine++; newLine++;
        return row;
      })}
    </div>
  );
}

interface ReviewProps {
  record: ReleaseRecord;
  product?: Product;
  canGoBack: boolean;
  onBack: () => void;
  onCheckAgain: () => void;
  onCancel: () => void;
  onPublish: () => void;
  onPublishAutomatically: () => void;
}

/** Everything Swift shows before approval (design-preview/new-release-safety.html, A). */
function Review({ record, product, canGoBack, onBack, onCheckAgain, onCancel, onPublish, onPublishAutomatically }: ReviewProps) {
  const [details, setDetails] = useState<ReviewDetails>();
  useEffect(() => { releases.review(record.id).then(setDetails, () => setDetails(undefined)); }, [record.id, record.state]);

  const blocking = (record.validation?.results ?? []).filter((r) => r.status === "failed");
  const readme = record.releaseKind === "readmeUpdate";
  const dryRun = record.mode === "dryRun";
  const automatic = (record.mode === "automatic" || product?.releaseMode === "automatic") && details?.automationReasons.length === 0;

  return (
    <>
      {dryRun && record.state === "completed" && (
        <div className="card" style={{ color: "var(--green)" }}>✓ Dry run complete. Everything was checked and staged; nothing was committed and the working copy was restored.</div>
      )}
      <div className="card hero">
        <div>
          <h2>{shortName(record.productName)} {record.previousVersion && !readme ? `${record.previousVersion} → ` : ""}{record.version}{readme ? " readme update" : ""}</h2>
          <div className="meta"><span>{record.productType === "theme" ? "Theme" : "Plugin"}</span><span>{record.mode === "dryRun" ? "Dry Run" : record.mode === "automatic" ? "Automatic" : "Assisted"}</span></div>
        </div>
      </div>

      <ReleaseSections record={record} details={details} approval />

      <div className="h-sec">Commit message</div>
      <div className="card"><pre className="mono selectable commit-msg">{record.preview?.commitMessage}</pre></div>

      <ActionBar note={dryRun ? "Dry run: nothing will be committed." : "Approving publishes exactly this preview. If the working copy changes, you'll approve again."} symbol="✓">
        {canGoBack && <button className="btn" onClick={onBack}>‹ Back</button>}
        {canGoBack && <button className="btn" onClick={onCheckAgain}>↻ Check Again</button>}
        {!canGoBack && <button className="btn danger" onClick={onCancel}>Cancel Release</button>}
        {canGoBack && !dryRun && <button className="btn danger" onClick={onCancel}>Cancel Release</button>}
        {!dryRun && (automatic
          ? <button className="btn blue" disabled={blocking.length > 0} onClick={onPublishAutomatically}>Publish Automatically</button>
          : <button className="btn blue" disabled={blocking.length > 0} title={details?.automationReasons.join("\n")} onClick={onPublish}>
              {readme ? "Update Readme…" : `Publish ${record.version ?? ""}…`}<kbd>⌘↩</kbd></button>)}
      </ActionBar>
      {!dryRun && <PublishShortcut enabled={!automatic && blocking.length === 0} onPublish={onPublish} />}
    </>
  );
}

/**
 * The sections Swift shows for a release, in New Release's Review and in History's detail:
 * tiles, What's new, Build, Checks, Changes and Excluded (`ReleaseDetailViews.swift`).
 */
export function ReleaseSections({ record, details, approval }: { record: ReleaseRecord; details?: ReviewDetails; approval?: boolean }) {
  const [showPassed, setShowPassed] = useState(false);
  const report = record.validation;
  const results = report?.results ?? [];
  const problems = results.filter((r) => r.status === "failed" || r.status === "warning");
  const passed = results.filter((r) => r.status === "passed");
  const warnings = results.filter((r) => r.status === "warning");
  const blocking = results.filter((r) => r.status === "failed");
  const checks = new Set(results.map((r) => r.check));
  const failedChecks = new Set(blocking.map((r) => r.check));
  const changes = displayedChanges(record.preview?.changes ?? []);
  const copies = changes.filter((c) => c.isCopy);
  const sections = useMemo(() => diffSections(record.preview?.diffExcerpt ?? ""), [record.preview?.diffExcerpt]);
  const files = record.inspection?.includedEntries.filter((e) => e.kind === "file") ?? [];
  const excluded = record.inspection?.issues.filter((i) => i.excluded) ?? [];
  return (
    <>
      <div className="tiles">
        {report && (
          <div className="card tile"><span className={`sym ${blocking.length ? "red" : "green"}`}>✓</span><div>
            <b>{blocking.length ? `${failedChecks.size} check(s) failed` : `${checks.size - failedChecks.size} of ${checks.size} checks passed`}</b>
            <small>{warnings.length ? `${warnings.length} warning(s)` : `${passed.length} results passed`}</small></div></div>
        )}
        {record.inspection && (
          <div className="card tile"><span className="sym blue">▣</span><div>
            <b>{files.length} files · {formatBytes(record.inspection.totalUncompressedSize)}</b>
            <small>{excluded.length === 0 ? "Nothing excluded" : `${excluded.length} excluded automatically`}</small></div></div>
        )}
        {record.preview && (
          <div className="card tile"><span className="sym orange">⇄</span><div>
            <b>{changes.length} SVN change(s)</b>
            <small>{copies.length ? `trunk + ${copies.map((c) => c.path).join(", ")}` : `${changes.filter((c) => c.kind === "modified").length} modified`}</small></div></div>
        )}
      </div>

      {details?.whatsNew && (
        <>
          <div className="h-sec">What's new in {record.version}</div>
          <div className="card"><pre className="mono selectable whats-new">{details.whatsNew}</pre>
            {details.upgradeNotice && <p className="muted" style={{ marginTop: 8 }}>⚑ {details.upgradeNotice}</p>}</div>
        </>
      )}

      {record.build && (
        <>
          <div className="h-sec">Build</div>
          <div className="card status-card"><span className={`sym ${record.build.exitCode === 0 ? "green" : "red"}`}>{record.build.exitCode === 0 ? "✓" : "!"}</span>
            <div><div className="mono">Built with {record.build.command}</div><small className="muted">Exit code {record.build.exitCode} in {record.build.durationSeconds.toFixed(1)} s</small></div></div>
        </>
      )}

      {report && (
        <>
          <div className="h-sec">Checks</div>
          <div className="card rows">
            {problems.map((r, i) => (
              <div key={i} className="r">
                <span className={`tag ${r.status === "failed" ? "red" : "orange"}`}>{r.status === "failed" ? "Blocks" : "Warning"}</span>
                <div><b>{r.name}</b> — {r.message}{r.filePath && <span className="mono faint"> {r.filePath}</span>}{r.suggestion && <div className="muted">{r.suggestion}</div>}</div>
              </div>
            ))}
            <button className="r passed-toggle" onClick={() => setShowPassed((s) => !s)}>
              <span className={`chev ${showPassed ? "open" : ""}`}>›</span><b className="muted">{passed.length} passed</b>
              <span className={`right ${blocking.length ? "red-text" : ""}`}>{blocking.length ? `${blocking.length} blocking` : "All required checks passed"}</span>
            </button>
            {showPassed && <div className="passed">{passed.map((r, i) => <span key={i} title={r.message}>{r.message}</span>)}</div>}
          </div>
        </>
      )}

      {record.preview && (record.state === "previewed" || record.state === "approved") && <AssetCompare releaseId={record.id} />}

      {record.preview && (
        <>
          <div className="h-sec">{approval ? "Changes to commit" : "Changes"}{approval && <span className="more" style={{ color: "var(--label-2)" }}>Your approval covers exactly this preview</span>}</div>
          {changes.map((c) => <DiffBox key={c.path} change={c} lines={c.isDirectory || c.isCopy ? undefined : sectionFor(sections, c.path)} />)}
          {record.preview.diffTruncated && <p className="hint">The diff was shortened for display; the commit contains every change.</p>}
        </>
      )}

      {excluded.length > 0 && (
        <>
          <div className="h-sec">Excluded from the release</div>
          <div className="card rows">
            {excluded.slice(0, 8).map((issue, i) => <div key={i} className="r"><span className="mono">{issue.path ?? "—"}</span><span className="right">{issue.message}</span></div>)}
            {excluded.length > 8 && <div className="r"><span className="muted">{excluded.length - 8} more</span></div>}
          </div>
        </>
      )}

    </>
  );
}

/** Research P1 #6: changed banners, icons and screenshots, live now vs. this release. */
function AssetCompare({ releaseId }: { releaseId: string }) {
  const [images, setImages] = useState<AssetImage[]>();
  useEffect(() => {
    let live = true;
    releases.assetImages(releaseId).then((i) => live && setImages(i), () => live && setImages([]));
    return () => { live = false; };
  }, [releaseId]);
  if (!images || images.length === 0) return null;
  return (
    <>
      <div className="h-sec">Assets<span className="more" style={{ color: "var(--label-2)" }}>{images.length} image{images.length === 1 ? "" : "s"} change on the WordPress.org page</span></div>
      {images.map((image) => (
        <div key={image.path} className="card asset-cmp">
          <div className="asset-head"><span className="mono selectable">{image.path}</span>
            <span className={`tag ${!image.before && image.after ? "green" : !image.after ? "red" : "blue"}`}>{!image.before && image.after ? "Added" : !image.after ? "Deleted" : "Modified"}</span></div>
          <div className="asset-pair">
            <AssetSide label="Live now" src={image.before} bytes={image.beforeBytes} path={image.path} empty="Not on WordPress.org yet" />
            <AssetSide label="This release" src={image.after} bytes={image.afterBytes} path={image.path} empty="Removed by this release" />
          </div>
        </div>
      ))}
    </>
  );
}

function AssetSide({ label, src, bytes, path, empty }: { label: string; src?: string; bytes?: number; path: string; empty: string }) {
  const [size, setSize] = useState<[number, number]>();
  // banner-772x250.png promises 772×250; say so when the image differs.
  const named = /-(\d+)x(\d+)\.[a-z]+$/i.exec(path);
  const mismatch = size && named && (size[0] !== Number(named[1]) || size[1] !== Number(named[2])) && !path.toLowerCase().endsWith(".svg");
  return (
    <figure>
      {src ? <div className="asset-img"><img src={src} alt={`${label}: ${path}`} onLoad={(e) => setSize([e.currentTarget.naturalWidth, e.currentTarget.naturalHeight])} /></div>
        : <div className="asset-img empty">{bytes != null ? "Too large to show" : empty}</div>}
      <figcaption>{label}{size ? ` · ${size[0]}×${size[1]}` : ""}{bytes != null ? ` · ${formatBytes(bytes)}` : ""}
        {mismatch && <span style={{ color: "var(--orange)" }}> · the name says {named![1]}×{named![2]}</span>}</figcaption>
    </figure>
  );
}

export function formatSize(bytes: number): string {
  return formatBytes(bytes);
}

/** ⌘↩ (Ctrl+Enter elsewhere) opens the publish confirmation, as in Swift. */
function PublishShortcut({ enabled, onPublish }: { enabled: boolean; onPublish: () => void }) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onPublish(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled, onPublish]);
  return null;
}

/** Swift's publish confirmation sheet, verbatim (design-preview/new-release-safety.html, B). */
function PublishConfirm({ record, onCancel, onPublish }: { record: ReleaseRecord; onCancel: () => void; onPublish: () => void }) {
  const readme = record.releaseKind === "readmeUpdate";
  const version = record.version ?? "";
  const count = displayedChanges(record.preview?.changes ?? []).length;
  const steps: [string, string][] = readme
    ? [["▤", `Update the readme in trunk and tags/${version}`], ["✓", "Verify both readmes on the server"]]
    : record.productType === "theme"
      ? [["⊞", `Create /${version} from the previous version`], ["✓", "Verify the server copy with SHA-256"]]
      : [["⇄", `Update trunk (${record.candidate?.entries.length ?? 0} files)`], ["⧉", `Copy trunk to tags/${version}`], ["✓", "Verify the server copy with SHA-256"]];
  // Escape cancels. Return confirms only through the focused Publish button (Swift's default
  // action), never through a window-wide key listener that a stray keypress could trigger.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); onCancel(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);
  return (
    <div className="scrim" onClick={onCancel}>
      <div className="card confirm" onClick={(e) => e.stopPropagation()}>
        <ProductIcon id={record.productID} type={record.productType} size={52} />
        <h3>{readme ? `Update the readme of ${record.productName} ${version} on WordPress.org?` : `Publish ${record.productName} ${version} to WordPress.org?`}</h3>
        <p className="muted">This commits {count} change(s) in a single revision. {readme ? "The released code is not touched." : "A released version can't be overwritten."}</p>
        <div className="rows">{steps.map(([symbol, text]) => <div key={text} className="r"><span className="faint">{symbol}</span>{text}</div>)}</div>
        <div className="two"><button className="btn" onClick={onCancel}>Cancel</button><button className="btn blue" autoFocus onClick={onPublish}>{readme ? "Update" : "Publish"}</button></div>
      </div>
    </div>
  );
}

/** Swift's failed/cancelled screen (design-preview/new-release-safety.html, D). */
function Stopped({ record, canGoBack, onBack, onCheckAgain, onRevert, onStartOver }: {
  record: ReleaseRecord; canGoBack: boolean; onBack: () => void; onCheckAgain: () => void; onRevert: () => void; onStartOver: () => void;
}) {
  const [confirmRevert, setConfirmRevert] = useState(false);
  const cancelled = record.state === "cancelled";
  const changes = record.repository?.workingCopyChanges ?? [];
  const problems = (record.validation?.results ?? []).filter((r) => r.status === "failed" || r.status === "warning");
  const shown = displayedChanges(record.preview?.changes ?? []);
  return (
    <>
      <div className="card status-card">
        <span className={`sym ${cancelled ? "gray" : "red"}`}>{cancelled ? "×" : "!"}</span>
        <div><h3>{cancelled ? "Release cancelled" : "Release stopped"}</h3>
          <p className="muted">{cancelled ? "Nothing was committed and the working copy was restored." : "Nothing was committed. Fix the problems below and prepare again."}</p>
          {record.errors.map((e, i) => <div key={i} className="mono selectable err-line">{e}</div>)}</div>
      </div>
      {changes.length > 0 && (
        <div className="card status-card">
          <span className="sym orange">⚠</span>
          <div style={{ flex: 1 }}><h3>The working copy has {changes.length} local change(s)</h3>
            <p className="muted">Releases start from a working copy that matches WordPress.org. ReleaseDock can copy everything changed into the Backups folder, revert, and run the checks again.</p>
            <pre className="mono faint selectable wc-changes">{changes.slice(0, 5).join("\n") + (changes.length > 5 ? `\n… and ${changes.length - 5} more` : "")}</pre></div>
          <button className="btn" style={{ flex: "none" }} onClick={() => setConfirmRevert(true)}>Back Up, Revert &amp; Check Again…</button>
        </div>
      )}
      {problems.length > 0 && (
        <>
          <div className="h-sec">Checks</div>
          <div className="card rows">
            {problems.map((r, i) => (
              <div key={i} className="r"><span className={`tag ${r.status === "failed" ? "red" : "orange"}`}>{r.status === "failed" ? "Blocks" : "Warning"}</span>
                <div><b>{r.name}</b> — {r.message}{r.suggestion && <div className="muted">{r.suggestion}</div>}</div></div>
            ))}
          </div>
        </>
      )}
      {shown.length > 0 && (
        <>
          <div className="h-sec">Changes</div>
          <div className="card change-list">{shown.map((c) => <div key={c.path} className="change"><span className={`st ${changeLetter(c) === "R" ? "M" : changeLetter(c)}`}><i>{changeLetter(c)}</i></span><span className="mono">{c.path}{c.isDirectory ? "/" : ""}</span></div>)}</div>
        </>
      )}
      <ActionBar note="Nothing was sent to WordPress.org." symbol="ⓘ">
        {canGoBack && <button className="btn" onClick={onBack}>‹ Back</button>}
        {canGoBack && <button className="btn blue" onClick={onCheckAgain}>↻ Check Again</button>}
        {!canGoBack && <button className="btn blue" onClick={onStartOver}>Start Over</button>}
      </ActionBar>
      {confirmRevert && (
        <div className="scrim" onClick={() => setConfirmRevert(false)}>
          <div className="card sheet" onClick={(e) => e.stopPropagation()}>
            <h3>Revert all local changes in the working copy?</h3>
            <p className="muted">Every changed, added, unversioned and ignored file plus the svn diff is copied into the Backups folder first. If any backup step fails, nothing is reverted.</p>
            <div className="actions"><button className="btn" onClick={() => setConfirmRevert(false)}>Cancel</button>
              <button className="btn danger" onClick={() => { setConfirmRevert(false); onRevert(); }}>Back Up and Revert</button></div>
          </div>
        </div>
      )}
    </>
  );
}

/** Swift's recovery card (design-preview/new-release-safety.html, E). */
function Recovery({ record, onInspect }: { record: ReleaseRecord; onInspect: () => void }) {
  const verified = record.verifiedNotCommitted;
  return (
    <>
      <div className="card status-card">
        <span className="sym orange">↻</span>
        <div><h3 style={{ color: "var(--orange)" }}>{verified ? "Verified: the commit is not in the repository" : "The commit outcome is uncertain"}</h3>
          <p className="muted">{verified
            ? "Nothing reached WordPress.org. You can publish again after reviewing the preview."
            : "The connection ended during the commit. ReleaseDock never retries blindly: inspect the repository to find out whether it landed."}</p>
          {record.errors.map((e, i) => <div key={i} className="mono faint selectable err-line">{e}</div>)}</div>
      </div>
      <ActionBar note="ReleaseDock decides from the repository, never by retrying." symbol="ⓘ">
        <button className="btn blue" onClick={onInspect}>Inspect Repository</button>
      </ActionBar>
    </>
  );
}

function Outcome({ record, onAnother, onViewHistory }: { record: ReleaseRecord; onAnother: () => void; onViewHistory?: () => void }) {
  const [details, setDetails] = useState<ReviewDetails>();
  useEffect(() => { releases.review(record.id).then(setDetails, () => {}); }, [record.id]);
  const published = record.state === "completed" && record.mode !== "dryRun";
  return (
    <>
      <div className="card hero">
        <div><h2>{published ? `Published ${shortName(record.productName)} ${record.version}` : stateLabel[record.state] ?? record.state}</h2>
          <div className="meta"><span className={`tag ${stateTone(record.state)}`}>{stateLabel[record.state] ?? record.state}</span></div></div>
      </div>
      {published && <ReleaseOutcome record={record} details={details} />}
      {!published && record.errors.length > 0 && <ul className="selectable">{record.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>}
      <ActionBar note="Release recorded in History." symbol="✓">
        {published && onViewHistory && <button className="btn" onClick={onViewHistory}>View in History</button>}
        <button className="btn blue" onClick={onAnother}>New Release</button>
      </ActionBar>
    </>
  );
}

type Dot = "done" | "waiting" | "warning" | "pending";
function StepDot({ state }: { state: Dot }) {
  return <span className={`step-dot ${state}`}>{state === "done" ? "✓" : state === "waiting" ? "⧗" : state === "warning" ? "!" : "◌"}</span>;
}

const shortDate = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Swift `ReleaseOutcomeSection`: commit, verification, the directory, GitHub, guidance. */
export function ReleaseOutcome({ record: initial, details }: { record: ReleaseRecord; details?: ReviewDetails }) {
  const [record, setRecord] = useState(initial);
  const [checking, setChecking] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => setRecord(initial), [initial]);
  const v = record.verification;
  const clean = !!v && v.missingFiles.length === 0 && v.unexpectedFiles.length === 0 && v.checksumMismatches.length === 0;
  const status = record.directoryStatus;
  const gh = record.githubRelease;
  const ghOk = !!gh && !gh.error && !!gh.url;
  const waitingTitle = status?.state === "notListed" ? "Not listed in the directory yet" : status?.state === "superseded" ? "A newer version is live" : "Waiting to go live";
  let waitingDetail = "WordPress.org offers new releases after a security review period (currently about 6 hours) and Release Confirmation, if enabled.";
  if (status) {
    if (status.listedVersion) waitingDetail = `The directory still offers ${status.listedVersion}. ` + waitingDetail;
    waitingDetail += ` Checked ${ago(swiftDate(status.checkedAt).getTime())}.`;
  }
  async function check() {
    setChecking(true); setError(undefined);
    try { setRecord(await releases.refreshDirectory(record.id)); } catch (e) { setError(errorText(e)); } finally { setChecking(false); }
  }
  async function github() {
    setWorking(true); setError(undefined);
    try { setRecord(await releases.publishGitHub(record.id)); } catch (e) { setError(`Could not create the GitHub release: ${errorText(e)}`); } finally { setWorking(false); }
  }
  return (
    <>
      <div className="card rows outcome-rows">
        <div className="r">
          <StepDot state={record.committedRevision ? "done" : "pending"} />
          <div className="grow"><b>{record.committedRevision ? `Committed in r${record.committedRevision}` : "Not committed"}</b>
            {v?.tagURL && <div className="mono faint selectable ellipsis">{v.tagURL}</div>}</div>
          {v?.tagURL && <button className="btn sm" title="Copy URL" onClick={() => navigator.clipboard.writeText(v.tagURL)}>Copy</button>}
        </div>
        {v && (
          <div className="r">
            <StepDot state={clean ? "done" : "warning"} />
            <div className="grow"><b>{clean ? "Verified" : "Verified with differences"}</b>
              <div className="muted small">{clean ? "The server copy matches the release candidate (SHA-256)." : `${v.missingFiles.length} missing · ${v.unexpectedFiles.length} unexpected · ${v.checksumMismatches.length} checksum difference(s)`}</div>
              {v.notes.map((n, i) => <div key={i} className="muted small">{n}</div>)}</div>
          </div>
        )}
        {details?.directoryTracked && (status?.state === "live" ? (
          <div className="r"><StepDot state="done" />
            <div className="grow"><b>Live on WordPress.org</b><div className="muted small">Sites are offered {record.version ?? ""}{status.liveSince ? ` · since ${shortDate.format(swiftDate(status.liveSince))}` : ""}</div></div></div>
        ) : (
          <>
            <div className="r"><StepDot state="waiting" />
              <div className="grow"><b>{waitingTitle}</b><div className="muted small">{waitingDetail}</div></div>
              {checking ? <span className="spinner" /> : <button className="btn sm" onClick={check}>Check Now</button>}</div>
            <div className="r"><StepDot state="pending" />
              <div className="grow"><b>Live on WordPress.org</b><div className="muted small">You'll get a notification</div></div></div>
          </>
        ))}
      </div>
      {record.releaseKind !== "readmeUpdate" && (details?.githubEnabled || gh) && (
        <div className="card rows outcome-rows">
          <div className="r"><span className="k muted">GitHub</span>
            <div className="grow">
              {ghOk ? <button className="link web" onClick={() => openUrl(gh!.url!)}>Release {gh!.tag}{gh!.assetName ? ` with ${gh!.assetName}` : ""} ↗</button>
                : gh?.error ? <span style={{ color: "var(--orange)" }}>⚠ {gh.error}</span>
                : <span className="muted">Not created yet</span>}
              {gh?.notes.map((n, i) => <div key={i} className="muted small">{n}</div>)}
            </div>
            {working ? <span className="spinner" /> : !ghOk && <button className="btn sm" onClick={github}>{gh ? "Try Again" : "Create GitHub Release"}</button>}
          </div>
        </div>
      )}
      {error && <p className="problem-text selectable">{error}</p>}
      {record.guidance.map((g, i) => <p key={i} className="muted guidance">ⓘ {g}</p>)}
      {record.productType === "plugin" && record.releaseKind !== "readmeUpdate" && record.mode !== "dryRun" && (
        <button className="link web guidance" onClick={() => openUrl("https://wordpress.org/plugins/developers/releases/")}>Open Release Confirmation ↗</button>
      )}
    </>
  );
}

function Credentials({ product, onClose, onSaved }: { product: Product; onClose: () => void; onSaved: () => void }) {
  const [username, setUsername] = useState(product.svnUsername ?? "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  async function save() {
    try { await releases.storeCredentials(product.id, username, password); onSaved(); } catch (e) { setError(errorText(e)); }
  }
  return (
    <div className="scrim" onClick={onClose}>
      <div className="card sheet" onClick={(e) => e.stopPropagation()}>
        <h3>SVN credentials for {product.name}</h3>
        <p className="muted">Enter your WordPress.org username (case-sensitive) and the SVN password generated under Profile → Account &amp; Security → SVN credentials. The password is stored only in {IS_MAC ? "your macOS Keychain" : "your system's credential store"} and passed to svn through standard input.</p>
        <input className="field" placeholder="Username" value={username} onChange={(e) => setUsername(e.target.value)} />
        <input className="field" type="password" placeholder="SVN password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {error && <p className="problem-text">{error}</p>}
        <div className="actions"><button className="btn" onClick={onClose}>Cancel</button><button className="btn blue" disabled={!username || !password} onClick={save}>{IS_MAC ? "Save to Keychain" : "Save"}</button></div>
      </div>
    </div>
  );
}
