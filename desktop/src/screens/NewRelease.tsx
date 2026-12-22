import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { highlight, Lang, langOf } from "../components/syntax";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { dropsClaimed, overSidebar } from "../components/dropGuard";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  AssetImage, CommitProgress, errorText, loginEvents, needsCredentials, PipelineEvent, PreviewChange, Product, productTabs, ReleaseKind, ReleaseMode, ReleaseRecord, ReleaseRow,
  releases, ReviewDetails, swiftDate, UiTestRelease,
} from "../api";
import { ProductIcon } from "../components/ProductIcon";
import { shortName } from "../components/Sidebar";
import { useSvnUsername } from "../components/useSvnUsername";
import { ago, stateLabel } from "./format";
import { type CheckGroup, groupChecks } from "./checkGroups";
import type { RestoreRequest } from "./RestoreBump";

/** Swift `CommitMessageTemplate.presets` and its defaults, plus the {wp} preset. */
const TEMPLATES = ["Release {name} {version}", "Release {version}", "Tagging version {version}", "Update to {version}", "Tested up to WordPress {wp}"];
const DEFAULT_VERSION_TEMPLATE = "Release {name} {version}";
const DEFAULT_README_TEMPLATE = "Update readme for {name} {version}";

type Stage = "package" | "running" | "review" | "publishing" | "done";

/** Swift `run`: a missing password opens the sheet; a rejected one also says so, verbatim. */
function credentialsError(e: unknown): string | undefined {
  const text = errorText(e);
  return /authentication (failed|required)/i.test(text) ? "WordPress.org rejected the SVN credentials. Nothing was committed." : undefined;
}

/** `ReleaseError::Cancelled`: the run stopped because the user cancelled it. */
const CANCELLED = /^The release was cancelled\./;

const IS_MAC = typeof navigator !== "undefined" && /Mac/.test(navigator.platform || navigator.userAgent);

/** States after which a commit may have reached the server (Swift `mayHaveCommitted`). */
const MAY_HAVE_COMMITTED = ["publishing", "verifying", "recoveryRequired"];
const TERMINAL = ["completed", "failed", "cancelled"];

interface Props {
  products: Product[];
  /** The window title for the release on screen: “Releasing Testimonial Slider 3.0.4”; undefined on the Package step. */
  onTitle?: (title: string | undefined) => void;
  /** For “Used Before” templates (Swift `recentCommitTemplates`). */
  releaseRows: ReleaseRow[];
  /** False while another section is shown: the release stays as it is (Swift keeps it in AppModel). */
  visible: boolean;
  /** The product New Release was opened for; applied only while no release is under way. */
  requestedProductId?: string;
  /** "readmeUpdate" opens New Release with Readme & Assets Update chosen (product screen's Update Readme…). */
  requestedKind?: ReleaseKind;
  /** The product on screen: the release's, or the one chosen for the next release. */
  onProduct?: (productId: string | undefined) => void;
  /** Changes each time New Release is opened for a new release: a finished release is cleared first. */
  freshToken?: number;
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
  const { products, releaseRows, visible, requestedProductId, requestedKind, freshToken, resumeId, onResumeTaken, pendingSource, onPendingTaken, svnInstalled, onChanged, autoRun, restore, onRestoreTaken, onBump } = props;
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
  // What is running, for Cancel Release: preparing and publishing stop until the commit starts.
  const [op, setOp] = useState<RunKind>("other");
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [commitProgress, setCommitProgress] = useState<CommitProgress>();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const cancelRequested = useRef(false);

  useEffect(() => { if (!productId && products[0]) setProductId(products[0].id); }, [products, productId]);
  useEffect(() => { if (product?.type !== "plugin") setKind("version"); }, [product]);
  // Swift: the requested product applies only while no release is under way.
  useEffect(() => { if (requestedProductId && !record && stage === "package") setProductId(requestedProductId); }, [requestedProductId]);
  useEffect(() => { if (requestedKind && !record && stage === "package") setKind(requestedKind); }, [requestedKind, requestedProductId]);
  // Opened again for a new release (sidebar, toolbar, ⌘N, a product's New Release): a finished release is cleared,
  // as Swift's buttons call `wizard.reset()`; one under way stays, and so does the package screen's choice.
  useEffect(() => {
    if (!freshToken) return;
    const finished = !!record && TERMINAL.includes(record.state);
    if (finished) reset();
    else if (record || stage !== "package") return;
    if (requestedProductId) setProductId(requestedProductId);
    if (requestedKind) setKind(requestedKind);
  }, [freshToken]);
  // The directory monitor found a release live (App reloads the rows): the finished release on screen follows.
  useEffect(() => {
    if (stage !== "done" || record?.state !== "completed") return;
    releases.get(record.id).then((r) => { if (r && r.directoryStatus?.state !== record.directoryStatus?.state) setRecord(r); }, () => {});
  }, [releaseRows]);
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
    const offProgress = listen<CommitProgress>("commit-progress", (e) => setCommitProgress(e.payload));
    return () => { off.then((f) => f()); offProgress.then((f) => f()); };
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
    setStage("running"); setLog([]); setError(undefined); setRecord(undefined); beginRun("prepare");
    setRunningTitle(`Exporting ${restore.oldVersion} from the repository`);
    releases.prepareRestore(restore).then((result) => {
      show(result);
      const exported = result.source?.folder?.path ?? result.source?.zip?.path;
      if (exported) setSource({ path: exported, kind: result.source?.zip ? "zip" : "folder" });
    }, (e) => {
      if (!wasCancelled(e)) setError(errorText(e));
      setStage("package");
    }).finally(() => { setRunningTitle("Checking the release…"); onChanged(); });
  }, [restore]);

  function beginRun(kind: RunKind) {
    setOp(kind); setStartedAt(Date.now()); setCommitProgress(undefined); setCancelling(false); setConfirmCancel(false);
    cancelRequested.current = false;
  }

  /** The run ended because the user cancelled it (Swift has no cancel while running). */
  function wasCancelled(e: unknown): boolean {
    return cancelRequested.current && CANCELLED.test(errorText(e));
  }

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
    setStage("running"); setLog([]); setError(undefined); setRecord(undefined); beginRun("prepare");
    try {
      const result = await releases.prepare({ productId: product.id, sourcePath: chosen.path, mode: chosenMode, kind, commitTemplate: template || undefined });
      show(result);
      return result;
    } catch (e) {
      if (wasCancelled(e)) setError(undefined);
      else if (needsCredentials(e)) { loginEvents.failed(product.id); setAskCredentials(true); setError(credentialsError(e)); } else setError(errorText(e));
      setStage("package");
    } finally {
      onChanged();
    }
  }

  async function publish(target = record, automatic = false) {
    if (!target || stage === "publishing") return;
    setConfirmPublish(false);
    setStage("publishing"); setError(undefined); beginRun("publish");
    try {
      show(await releases.approveAndPublish(target.id, automatic));
      loginEvents.ok(target.productID);
    } catch (e) {
      // Cancelled before the commit: back to Package, as Cancel Release on Review does.
      if (wasCancelled(e)) { setStage("package"); setRecord(undefined); return; }
      if (needsCredentials(e)) { loginEvents.failed(target.productID); setAskCredentials(true); setError(credentialsError(e)); } else setError(errorText(e));
      // The record decides what comes next (it may now need recovery).
      const latest = await releases.get(target.id).catch(() => null);
      if (latest) show(latest); else setStage("review");
    } finally {
      onChanged();
    }
  }

  /** Cancel Release while preparing or publishing (design-preview/release-progress.html, D). */
  async function cancelRun(id: string | undefined) {
    setConfirmCancel(false);
    if (!id) return;
    cancelRequested.current = true;
    try {
      if (await releases.cancelRunning(id)) setCancelling(true);
      else cancelRequested.current = false;
    } catch (e) { cancelRequested.current = false; setError(errorText(e)); }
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
    setStage("running"); setRunningTitle("Backing up and reverting the working copy"); beginRun("other");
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
    setStage("running"); setRunningTitle("Inspecting the repository"); beginRun("other");
    try { show(await releases.recover(record.id)); } catch (e) { setError(errorText(e)); setStage("done"); }
    finally { setRunningTitle("Checking the release…"); onChanged(); }
  }

  function reset() {
    setStage("package"); setRecord(undefined); setSource(undefined); setModeOverride(undefined); setError(undefined); setLog([]);
    setKind("version"); setTemplate(product?.commitMessageTemplate ?? "");
  }

  const exampleSummary = useMemo(() => {
    const t = template.trim() || (kind === "readmeUpdate" ? "Update readme for {name} {version}" : "Release {name} {version}");
    return t.replaceAll("{name}", product?.name ?? "Plugin").replaceAll("{slug}", product?.slug ?? "plugin")
      .replaceAll("{version}", "1.2.0").replaceAll("{previous}", product?.currentVersion ?? "1.1.0").replaceAll("{wp}", "7.1");
  }, [template, kind, product]);

  const defaultTemplate = kind === "readmeUpdate" ? DEFAULT_README_TEMPLATE : DEFAULT_VERSION_TEMPLATE;
  // Swift `recentCommitTemplates`: this product's last five distinct templates, newest first.
  const recentTemplates = useMemo(() => [...new Set(releaseRows
    .filter((r) => r.productId === product?.id && r.commitTemplate)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((r) => r.commitTemplate!))].slice(0, 5), [releaseRows, product?.id]);

  const canStart = !!product && !!source && svnInstalled && !templateProblem;

  // The current run: its events, its release, and whether its commit has started.
  const runLog = log.filter((e) => e.at >= startedAt - 1000);
  const runningId = record?.id ?? log[log.length - 1]?.releaseId;
  const committing = stage === "publishing" && runLog.some((e) => e.releaseId === runningId && (e.state === "publishing" || e.state === "verifying"));
  const progress = commitProgress?.releaseId === runningId ? commitProgress : undefined;
  const fileChanges = record?.preview?.changes.filter((c) => !c.isDirectory).length ?? 0;
  const runSubtitle = stage === "publishing" && record
    ? `${fileChanges} changed file${fileChanges === 1 ? "" : "s"}${record.releaseKind !== "readmeUpdate" && record.version ? ` and the new tag ${record.version}` : ""}, in one commit`
    : product ? `${shortName(product.name)} · ${MODE_LABEL[mode]}` : "";

  // Which product and version this is, in every step (design-preview/release-identity.html).
  const inspectedVersion = runLog.map((e) => /version ([^\s;,]+?)\.?$/.exec(e.message)?.[1]).filter(Boolean).pop();
  const shownVersion = record?.version ?? inspectedVersion;
  const readmeRun = (record?.releaseKind ?? kind) === "readmeUpdate";
  const ticketPhase: TicketPhase | undefined = stage === "running" ? "checking" : stage === "review" ? "review" : stage === "publishing" ? "going"
    : stage === "done" && record ? (record.state === "completed" ? (record.mode === "dryRun" ? "review" : record.directoryStatus?.state === "live" || record.directoryStatus?.state === "superseded" ? "live" : "released")
      : record.state === "recoveryRequired" ? "recovery" : "not") : undefined;
  const ticketName = record?.productName ?? product?.name;
  const releaseTitle = ticketPhase && ticketName
    ? `${ticketPhase === "live" || ticketPhase === "released" ? "Released" : ticketPhase === "not" ? "Release stopped:" : ticketPhase === "review" ? "Review" : ticketPhase === "recovery" ? "Needs recovery:" : "Releasing"} ${shortName(ticketName)}${shownVersion ? ` ${shownVersion}` : ""}`
    : undefined;
  useEffect(() => { props.onTitle?.(visible ? releaseTitle : undefined); }, [releaseTitle, visible]);
  useEffect(() => { props.onProduct?.(record?.productID ?? productId); }, [record?.productID, productId]);
  const changeCount = record?.preview?.changes.length;
  const ticketMeta = <>
    <span>{(record?.productType ?? product?.type) === "theme" ? "Theme" : "Plugin"}</span>
    <span>{record?.mode === "dryRun" || mode === "dryRun" ? "Dry Run" : MODE_LABEL[record?.mode ?? mode]}</span>
    {stage === "review" && changeCount != null && <span>{changeCount} SVN change{changeCount === 1 ? "" : "s"}</span>}
    {stage === "publishing" && product && <span className="mono">{product.svnRepositoryURL.replace(/^\w+:\/\//, "").replace(/\/$/, "")}</span>}
    {ticketPhase === "released" && <span>Committed · WordPress.org makes it live after its review</span>}
    {ticketPhase === "live" && <span>Live on WordPress.org</span>}
    {ticketPhase === "not" && <span style={{ color: "var(--red)" }}>{record?.state === "cancelled" ? "Release cancelled" : "Release stopped"} · nothing was committed</span>}
  </>;

  return (
    <div className="pad new-release" style={visible ? undefined : { display: "none" }}>
      {ticketPhase && ticketName && (record?.productID ?? productId) && (
        <ReleaseTicket productId={(record?.productID ?? productId)!} type={record?.productType ?? product?.type ?? "plugin"} name={ticketName}
          from={record?.previousVersion ?? product?.currentVersion} to={shownVersion} readme={readmeRun} phase={ticketPhase}
          revision={record?.committedRevision} meta={ticketMeta} />
      )}
      <Steps stage={stage} record={record} source={source?.path} runLog={runLog} progress={progress} checking={op === "prepare"} />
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
            : <p className="hint">For example “{exampleSummary}”. Tokens: {"{name} {slug} {version} {previous} {wp}"} ({"{wp}"} is the package readme's Tested up to). ReleaseDock adds its release ID on the next line so an interrupted commit can be found.</p>}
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
          <RunProgress kind={stage === "publishing" ? "publish" : op === "prepare" ? "checks" : "other"} log={log} runLog={runLog}
            title={stage === "running" ? runningTitle : "Publishing to WordPress.org…"} subtitle={runSubtitle}
            progress={progress} changes={record?.preview?.changes} startedAt={startedAt} />
          {committing ? (
            <ActionBar note="The commit is being sent. It can't be cancelled now. Keep ReleaseDock open." symbol={<LockGlyph />} tone="lock">
              <button className="btn" disabled title="A release cannot be cancelled once publishing started; use recovery.">Cancel Release</button>
            </ActionBar>
          ) : (
            <ActionBar note={stage === "publishing" ? "You can cancel until the commit starts." : "You can cancel at any time before the commit."} symbol="ⓘ">
              {op !== "other" && runningId && (
                <button className="btn danger" disabled={cancelling} onClick={() => setConfirmCancel(true)}>{cancelling ? "Cancelling…" : "Cancel Release"}</button>
              )}
            </ActionBar>
          )}
        </>
      )}

      {stage === "review" && record && (
        <Review record={record} product={product} canGoBack={canGoBack}
          onBack={backToPackage} onCheckAgain={checkAgain} onCancel={cancel}
          onPublish={() => setConfirmPublish(true)} onPublishAutomatically={() => publish(record, true)} onRecord={show} />
      )}

      {stage === "done" && record && record.state === "recoveryRequired" && <Recovery record={record} onInspect={recover} />}
      {stage === "done" && record && (record.state === "failed" || record.state === "cancelled") && (
        <Stopped record={record} canGoBack={canGoBack} onBack={backToPackage} onCheckAgain={checkAgain} onRevert={revertAndCheckAgain} onStartOver={reset} />
      )}
      {stage === "done" && record && !["recoveryRequired", "failed", "cancelled"].includes(record.state) && (
        <Outcome record={record} onRecord={setRecord} onAnother={reset} onViewHistory={props.onViewHistory} />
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
      {confirmCancel && (stage === "running" || stage === "publishing") && !committing && (
        <CancelConfirm onKeep={() => setConfirmCancel(false)} onCancel={() => cancelRun(runningId)} />
      )}
      {confirmPublish && record && <PublishConfirm record={record} onCancel={() => setConfirmPublish(false)} onPublish={() => publish()} />}
      {askCredentials && product && (
        <Credentials product={product} onClose={() => setAskCredentials(false)}
          onSaved={() => { setAskCredentials(false); setError(undefined); if (record && stage === "review") publish(record); else if (stage === "package") prepare(); }} />
      )}
    </div>
  );
}

const MODE_LABEL: Record<ReleaseMode, string> = { assisted: "Assisted", dryRun: "Dry Run", automatic: "Automatic" };

/** The pipeline's preparation states, in order: the Checks bar fills by them. */
const CHECK_STEPS = ["detected", "inspected", "validated", "staged", "previewed"];
const UPCOMING_CHECKS: Record<string, string> = {
  inspected: "Inspect the package", validated: "Run the checks", staged: "Stage into the working copy", previewed: "Build the SVN preview",
};

type RunKind = "prepare" | "publish" | "other";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The step rail (design-preview/release-progress.html, A1): finished steps in green, live status under the current one. */
/** One count for the commit, in the step rail and the progress card: files whose content was sent, of those to send.
 *  Paths without content (the new tag folder, deletions) are counted by svn but not shown as a second number. */
function filesSent(p: CommitProgress) {
  return p.totalFiles > 0 ? `${p.filesSent} of ${p.totalFiles} file${p.totalFiles === 1 ? "" : "s"} sent` : `${p.paths} of ${p.totalPaths} changes sent`;
}

/** The release ticket (design-preview/release-identity.html): which product, which version change, and whether
 *  the new version is out yet — the same card in every step. */
type TicketPhase = "checking" | "review" | "going" | "released" | "live" | "not" | "recovery";
const PHASE_NOTE: Record<TicketPhase, string> = { checking: "checking", review: "ready to approve", going: "going out", released: "released", live: "live", not: "not released", recovery: "needs recovery" };

function ReleaseTicket({ productId, type, name, from, to, readme, phase, revision, meta }: {
  productId: string; type: "plugin" | "theme"; name: string; from?: string; to?: string; readme: boolean;
  phase: TicketPhase; revision?: number; meta: React.ReactNode;
}) {
  // Committed is "released"; "live" waits until WordPress.org serves it (after its security review).
  const toNote = (phase === "live" || phase === "released") && revision ? `${PHASE_NOTE[phase]} · r${revision}` : readme && phase !== "not" ? `readme update · ${PHASE_NOTE[phase]}` : PHASE_NOTE[phase];
  const fromNote = phase === "live" ? "before" : phase === "not" || phase === "released" ? "still live" : "live now";
  const arrow = phase === "going" ? "going" : phase === "live" || phase === "released" ? "live" : phase === "not" ? "not" : phase === "recovery" ? "warn" : "";
  return (
    <div className="ticket">
      <span className="icon"><ProductIcon id={productId} type={type} size={52} /></span>
      <span className="name" title={name}>{name}</span>
      <span className="ver">
        {from && !readme && <><span className={`vp from ${phase === "not" ? "ph-live" : ""}`}>{from}<small>{fromNote}</small></span><span className={`arw ${arrow}`} /></>}
        {to && <span className={`vp to ph-${phase === "released" ? "live" : phase}`}><span className="num">{to}</span><small>{toNote}</small></span>}
      </span>
      <span className="meta">{meta}</span>
    </div>
  );
}

function Steps({ stage, record, source, runLog, progress, checking }: {
  stage: Stage; record?: ReleaseRecord; source?: string; runLog: PipelineEvent[]; progress?: CommitProgress; checking: boolean;
}) {
  const order: [Stage[], string][] = [[["package"], "Package"], [["running"], "Checks"], [["review"], "Review"], [["publishing", "done"], "Publish"]];
  const current = order.findIndex(([s]) => s.includes(stage));
  const published = stage === "done" && record?.state === "completed";
  const isDone = (i: number) => i < current || (published && i === current);
  const step = CHECK_STEPS.indexOf(runLog[runLog.length - 1]?.state ?? "");
  const warnings = record?.validation?.results.filter((r) => r.status === "warning").length ?? 0;
  const last = runLog[runLog.length - 1]?.state;
  const sub = (i: number): string => {
    if (i === 0) return isDone(0) && source ? (/\.zip$/i.test(source) ? "ZIP" : "Folder") : "";
    if (i === 1) {
      if (isDone(1)) return warnings ? plural(warnings, "warning") : "Passed";
      return checking && step >= 0 ? `Step ${step + 1} of ${CHECK_STEPS.length}` : "";
    }
    if (i === 2) return isDone(2) && record?.mode !== "dryRun" ? "Approved" : "";
    if (published) return record?.committedRevision ? `Revision ${record.committedRevision}` : "Published";
    if (stage === "done") return record?.state === "cancelled" ? "Cancelled" : record?.state === "recoveryRequired" ? "Needs recovery" : "Stopped";
    if (stage !== "publishing") return "";
    if (last === "verifying") return "Verifying";
    if (progress) return filesSent(progress);
    return last === "publishing" ? "Committing" : "Preparing";
  };
  return (
    <div className="rail">
      {order.map(([, label], i) => {
        const stopped = i === current && stage === "done" && !!record && ["failed", "cancelled", "recoveryRequired"].includes(record.state);
        const state = isDone(i) ? "done" : stopped ? "cur stop" : i === current ? "cur" : "";
        const text = sub(i);
        return (
          <Fragment key={label}>
            {i > 0 && <div className={`bar ${isDone(i) ? "full" : i === current ? "half" : ""}`}><i /></div>}
            <div className={`s ${state}`}>
              <span className="dot">{state === "done" ? <CheckGlyph /> : i + 1}</span>
              <span className="lbl">{label}</span>
              {text && <span className="sub" title={i === 0 && source ? source : text}>{text}</span>}
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}

const CheckGlyph = () => (
  <svg viewBox="0 0 16 16" aria-hidden><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
);
const LockGlyph = () => (
  <svg viewBox="0 0 16 16" aria-hidden><rect x="3" y="7" width="10" height="7" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M5.3 7V5a2.7 2.7 0 0 1 5.4 0v2" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
);

function Choice({ on, title, detail, onClick }: { on: boolean; title: string; detail: string; onClick: () => void }) {
  return (
    <button className={`card choice ${on ? "on" : ""}`} onClick={onClick}>
      <b>{title}</b><span className="muted">{detail}</span>
    </button>
  );
}

/** Swift's ActionBar: a note on the left, the actions on the right. */
/** Stays at the bottom of the window when the page is longer (design-preview/stopped-checks-actionbar.html). */
function ActionBar({ note, symbol, tone, children }: { note: string; symbol: React.ReactNode; tone?: "lock"; children?: React.ReactNode }) {
  const dock = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const element = dock.current;
    if (!element) return;
    // The dock sits 1px below the scroll area's edge while it sticks, so it is then never fully visible.
    const observer = new IntersectionObserver(([entry]) => setStuck(entry.intersectionRatio < 1), { root: element.closest(".content"), threshold: 1 });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={dock} className={`actionbar-dock ${stuck ? "stuck" : ""}`}>
      <div className="actionbar">
        <span className={`say ${tone ?? ""}`}>{symbol} {note}</span>
        {children}
      </div>
    </div>
  );
}

const FILES_SHOWN = 12;

/** Check results, identical ones as one row with the files they name (design-preview/stopped-checks-actionbar.html). */
function CheckRows({ groups }: { groups: CheckGroup[] }) {
  return <>{groups.map((group, i) => <CheckRow key={i} group={group} />)}</>;
}

function CheckRow({ group: { result: r, paths } }: { group: CheckGroup }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const many = paths.length > 1;
  const shown = all ? paths : paths.slice(0, FILES_SHOWN);
  return (
    <div className="r chk">
      <span className={`tag ${r.status === "failed" ? "red" : "orange"}`}>{r.status === "failed" ? "Blocks" : "Warning"}</span>
      <div className="chk-body"><b>{r.name}</b> — {r.message}{r.suggestion && <div className="muted">{r.suggestion}</div>}
        {paths.length === 1 && <div className="chk-path mono selectable" title={paths[0]}>{paths[0]}</div>}
        {many && open && (
          <>
            <div className="chk-files mono selectable">{shown.map((path, i) => <div key={i} title={path}>{path}</div>)}</div>
            {shown.length < paths.length && <button className="chk-more" onClick={() => setAll(true)}>Show all {paths.length}</button>}
          </>
        )}
      </div>
      {many && (
        <button className="chk-count" aria-expanded={open} onClick={() => { setOpen((o) => !o); setAll(false); }}>
          {paths.length} files
          <svg viewBox="0 0 10 10" aria-hidden><path d="M3.5 1.5L7 5l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
      )}
    </div>
  );
}

const elapsed = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

function warningsIn(message: string): number {
  const match = /\((\d+) warning\(s\)\)/.exec(message);
  return match ? Number(match[1]) : 0;
}

/** A running preparation or publish (design-preview/release-progress.html, B and C). The messages are the pipeline's, verbatim. */
function RunProgress({ kind, log, runLog, title, subtitle, progress, changes, startedAt }: {
  kind: "checks" | "publish" | "other"; log: PipelineEvent[]; runLog: PipelineEvent[]; title: string; subtitle: string;
  progress?: CommitProgress; changes?: PreviewChange[]; startedAt: number;
}) {
  const [now, setNow] = useState(() => Date.now());
  const [showChecks, setShowChecks] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight }); }, [log.length]);
  const time = elapsed(now - startedAt);
  const last = runLog[runLog.length - 1];

  let heading = title, glyph = <ShieldGlyph />, fraction: number | undefined, right = "", detail = last?.message ?? "", detailRight = "";
  let upcoming: string[] = [];
  const verifying = runLog.some((e) => e.state === "verifying");
  const committing = runLog.some((e) => e.state === "publishing");
  if (kind === "checks") {
    const step = CHECK_STEPS.indexOf(last?.state ?? "");
    if (step >= 0) {
      fraction = (step + 1) / CHECK_STEPS.length;
      right = `Step ${step + 1} of ${CHECK_STEPS.length} · ${time}`;
      upcoming = CHECK_STEPS.slice(step + 1).map((s) => UPCOMING_CHECKS[s]);
    } else right = time;
  } else if (kind === "publish") {
    glyph = <UploadGlyph />;
    if (verifying) {
      heading = "Verifying the commit…"; right = time;
    } else if (committing && progress) {
      heading = "Sending files to WordPress.org…";
      fraction = progress.fraction;
      const sending = progress.filesSent > 0;
      right = `${filesSent(progress)} · ${time}`;
      detail = sending ? "Transmitting file data" : progress.action ?? "";
      detailRight = progress.path ?? "";
      upcoming = ["Verify the commit in the repository"];
    } else {
      right = committing ? time : `Preparing · ${time}`;
      upcoming = committing ? ["Verify the commit in the repository"] : ["Commit to WordPress.org", "Verify the commit in the repository"];
    }
  } else right = time;

  // While publishing, the checks that led here fold into one row.
  const folded = kind === "publish" ? log.filter((e) => CHECK_STEPS.includes(e.state)) : [];
  const rows = kind === "publish" && !showChecks ? log.filter((e) => !CHECK_STEPS.includes(e.state)) : log;
  const warnings = folded.reduce((n, e) => n + warningsIn(e.message), 0);
  const counts = kind === "publish" && (committing || verifying) && changes ? {
    added: changes.filter((c) => c.kind === "added" && !c.isDirectory).length,
    modified: changes.filter((c) => c.kind === "modified" || c.kind === "replaced").length,
    deleted: changes.filter((c) => c.kind === "deleted").length,
  } : undefined;

  return (
    <div className="card run">
      <div className="run-hero">
        <span className="glyph">{glyph}</span>
        <div className="t"><h3>{heading}</h3>{subtitle && <p>{subtitle}</p>}</div>
        <div className="right">
          {fraction !== undefined && <div className="pct">{Math.round(fraction * 100)}%</div>}
          <div className="eta">{right}</div>
        </div>
      </div>
      <div className={`pbar ${fraction === undefined ? "indet" : ""}`} role="progressbar" aria-valuemin={0} aria-valuemax={100}
        aria-valuenow={fraction === undefined ? undefined : Math.round(fraction * 100)}>
        <i style={fraction === undefined ? undefined : { width: `${fraction * 100}%` }} />
      </div>
      <div className="pmeta"><span>{detail}</span><span className="mono">{detailRight}</span></div>
      {counts && (
        <div className="counts">
          <span className="a">+{counts.added} added</span><span className="m">~{counts.modified} modified</span><span className="d">−{counts.deleted} deleted</span>
        </div>
      )}
      <div className="tl-head">Activity</div>
      <ul className="tl selectable" ref={list}>
        {folded.length > 0 && (
          <li className="g"><button className="grp" onClick={() => setShowChecks((v) => !v)}>
            {showChecks ? "▾" : "▸"} Checks · {plural(folded.length, "step")}{warnings ? ` · ${plural(warnings, "warning")}` : ""}
          </button></li>
        )}
        {rows.map((e, i) => {
          const latest = i === rows.length - 1;
          const tone = latest ? "now" : warningsIn(e.message) ? "warn" : "ok";
          return (
            <li key={`${e.at}-${i}`} className={tone}>
              <span className="mk">{latest ? <span className="spinner" /> : tone === "warn" ? <WarnDot /> : <DoneDot />}</span>
              <span className="txt">{e.message}</span>
              <span className="st">{stateLabel[e.state] ?? e.state}</span>
            </li>
          );
        })}
        {upcoming.map((text) => (
          <li key={text} className="wait"><span className="mk" /><span className="txt">{text}</span><span className="st" /></li>
        ))}
      </ul>
    </div>
  );
}

const ShieldGlyph = () => (
  <svg viewBox="0 0 20 20" aria-hidden><path d="M10 2.5l6 2.3v4.6c0 3.9-2.6 6.6-6 8.1-3.4-1.5-6-4.2-6-8.1V4.8z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" /><path d="M7.2 10l2 2 3.6-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>
);
const UploadGlyph = () => (
  <svg viewBox="0 0 20 20" aria-hidden><path d="M10 13V3.5M6 7l4-4 4 4M4 12.5v2.5a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5v-2.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
);
const DoneDot = () => (
  <svg viewBox="0 0 16 16" aria-hidden><circle cx="8" cy="8" r="7" fill="currentColor" /><path d="M4.8 8.2l2.2 2.2 4.2-4.6" fill="none" stroke="var(--card)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
);
const WarnDot = () => (
  <svg viewBox="0 0 16 16" aria-hidden><circle cx="8" cy="8" r="7" fill="currentColor" /><path d="M8 4.5v4.2M8 11v.3" stroke="var(--card)" strokeWidth="1.8" strokeLinecap="round" /></svg>
);

/** Cancel Release while a run is under way: it stops work in progress, so it asks first (design D). */
function CancelConfirm({ onKeep, onCancel }: { onKeep: () => void; onCancel: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); onKeep(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onKeep]);
  return (
    <div className="scrim" onClick={onKeep}>
      <div className="card sheet" onClick={(e) => e.stopPropagation()}>
        <h3>Cancel this release?</h3>
        <p className="muted">The running check stops and the working copy is restored. Nothing has been sent to WordPress.org.</p>
        <div className="actions"><button className="btn" autoFocus onClick={onKeep}>Keep Going</button><button className="btn danger" onClick={onCancel}>Cancel Release</button></div>
      </div>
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
  /** The release after its commit summary was edited (the preview is rebuilt). */
  onRecord: (record: ReleaseRecord) => void;
}

/** Everything Swift shows before approval (design-preview/new-release-safety.html, A). */
function Review({ record, product, canGoBack, onBack, onCheckAgain, onCancel, onPublish, onPublishAutomatically, onRecord }: ReviewProps) {
  const [editingMessage, setEditingMessage] = useState(false);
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

      <ReleaseSections record={record} details={details} approval />

      <div className="h-sec">Commit message</div>
      <CommitMessage record={record} editable={!dryRun} onEditing={setEditingMessage} onSaved={onRecord} />

      <ActionBar note={dryRun ? "Dry run: nothing will be committed." : editingMessage ? "Finish editing the commit message to publish." : "Approving publishes exactly this preview. If the working copy changes, you'll approve again."} symbol="✓">
        {canGoBack && <button className="btn" onClick={onBack}>‹ Back</button>}
        {canGoBack && <button className="btn" onClick={onCheckAgain}>↻ Check Again</button>}
        {!canGoBack && <button className="btn danger" onClick={onCancel}>Cancel Release</button>}
        {canGoBack && !dryRun && <button className="btn danger" onClick={onCancel}>Cancel Release</button>}
        {!dryRun && (automatic
          ? <button className="btn blue" disabled={blocking.length > 0 || editingMessage} onClick={onPublishAutomatically}>Publish Automatically</button>
          : <button className="btn blue" disabled={blocking.length > 0 || editingMessage} title={details?.automationReasons.join("\n")} onClick={onPublish}>
              {readme ? "Update Readme…" : `Publish ${record.version ?? ""}…`}<kbd>⌘↩</kbd></button>)}
      </ActionBar>
      {!dryRun && <PublishShortcut enabled={!automatic && blocking.length === 0 && !editingMessage} onPublish={onPublish} />}
    </>
  );
}

/** The commit message on Review (design-preview/commit-message-review.html): the summary line can be edited; the
 *  release-ID line is locked, because ReleaseDock finds an interrupted commit by it. */
function CommitMessage({ record, editable, onEditing, onSaved }: {
  record: ReleaseRecord; editable: boolean; onEditing: (editing: boolean) => void; onSaved: (record: ReleaseRecord) => void;
}) {
  const lines = (record.preview?.commitMessage ?? "").split("\n");
  const summary = lines[0] ?? "";
  const marker = lines.find((l) => l.startsWith("ReleaseDock-Release-ID:")) ?? "";
  const [draft, setDraft] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const editing = draft !== undefined;
  useEffect(() => { onEditing(editing); }, [editing]);
  useEffect(() => { if (editing) input.current?.select(); }, [editing]);
  const problem = editing && !draft.trim() ? "Enter a summary. The commit message can't be empty." : undefined;
  const cancel = () => { setDraft(undefined); setError(undefined); };
  async function save() {
    if (draft === undefined || problem || saving) return;
    if (draft.trim() === summary) { cancel(); return; }
    setSaving(true); setError(undefined);
    try { onSaved(await releases.setCommitSummary(record.id, draft)); setDraft(undefined); setSaved(true); }
    catch (e) { setError(errorText(e)); }
    finally { setSaving(false); }
  }
  return (
    <>
      <div className="card cmsg">
        <div className="line">
          {editing ? (
            <>
              <div className="editor">
                <input ref={input} className={problem || error ? "bad" : ""} value={draft} disabled={saving} aria-label="Commit summary"
                  onChange={(e) => { setDraft(e.target.value.replace(/[\r\n]/g, " ")); setError(undefined); }}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); } }} />
                <span className={`hint ${problem || error ? "problem" : ""}`}>{problem ?? error ?? "Return saves · Esc cancels. Saving rebuilds the preview, so Publish covers the new message."}</span>
              </div>
              <div className="btns">
                <button className="btn sm" disabled={saving} onClick={cancel}>Cancel</button>
                <button className="btn sm blue" disabled={!!problem || saving} onClick={save}>{saving ? <><span className="spinner" />Saving…</> : "Save"}</button>
              </div>
            </>
          ) : (
            <>
              <span className="summary selectable">{summary}</span>
              {record.commitSummary && <span className="edited">Edited</span>}
              {editable && <button className="btn sm" onClick={() => { setSaved(false); setDraft(summary); }}>Edit…</button>}
            </>
          )}
        </div>
        {marker && (
          <div className="line"><span className="marker selectable">{marker}</span>
            <span className="lock" title="ReleaseDock finds an interrupted commit by this line"><LockGlyph />Finds an interrupted commit</span></div>
        )}
      </div>
      {saved && <div className="cmsg-saved"><span className="sym">✓</span>Commit message updated. The preview was rebuilt.</div>}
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
  const problemGroups = useMemo(() => groupChecks(results.filter((r) => r.status === "failed" || r.status === "warning")), [results]);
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
            <CheckRows groups={problemGroups} />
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
  const problems = groupChecks((record.validation?.results ?? []).filter((r) => r.status === "failed" || r.status === "warning"));
  const blockingRows = problems.filter((g) => g.result.status === "failed").length;
  const warningRows = problems.length - blockingRows;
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
          <div className="h-sec">Checks <span className="h-count">{[blockingRows && `${blockingRows} blocking`, warningRows && plural(warningRows, "warning")].filter(Boolean).join(" · ")}</span></div>
          <div className="card rows"><CheckRows groups={problems} /></div>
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

function Outcome({ record, onRecord, onAnother, onViewHistory }: { record: ReleaseRecord; onRecord: (r: ReleaseRecord) => void; onAnother: () => void; onViewHistory?: () => void }) {
  const [details, setDetails] = useState<ReviewDetails>();
  useEffect(() => { releases.review(record.id).then(setDetails, () => {}); }, [record.id]);
  const published = record.state === "completed" && record.mode !== "dryRun";
  return (
    <>
      {published && <ReleaseOutcome record={record} details={details} onRecord={onRecord} />}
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
/** `onRecord`: Check Now and GitHub update the release, so New Release's header follows (it says what is live). */
export function ReleaseOutcome({ record: initial, details, onRecord }: { record: ReleaseRecord; details?: ReviewDetails; onRecord?: (r: ReleaseRecord) => void }) {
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
    try { const r = await releases.refreshDirectory(record.id); setRecord(r); onRecord?.(r); } catch (e) { setError(errorText(e)); } finally { setChecking(false); }
  }
  async function github() {
    setWorking(true); setError(undefined);
    try { const r = await releases.publishGitHub(record.id); setRecord(r); onRecord?.(r); } catch (e) { setError(`Could not create the GitHub release: ${errorText(e)}`); } finally { setWorking(false); }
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
  const user = useSvnUsername(username, setUsername);
  const canSave = !!username.trim() && !!password && !user.error;
  async function save() {
    if (!canSave) return;
    try { await releases.storeCredentials(product.id, username.trim(), password); onSaved(); } catch (e) { setError(errorText(e)); }
  }
  return (
    <div className="scrim" onClick={onClose}>
      <div className="card sheet" onClick={(e) => e.stopPropagation()}>
        <h3>SVN credentials for {product.name}</h3>
        <p className="muted">Enter your WordPress.org username (case-sensitive) and the SVN password generated under Profile → Account &amp; Security → SVN credentials. The password is stored only in {IS_MAC ? "your macOS Keychain" : "your system's credential store"} and passed to svn through standard input.</p>
        <input {...user.inputProps} placeholder="Username" />
        {user.message && <p className={`field-msg${user.error ? " error" : ""}`}>{user.message}</p>}
        <input className="field" type="password" placeholder="SVN password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {error && <p className="problem-text">{error}</p>}
        <div className="actions"><button className="btn" onClick={onClose}>Cancel</button><button className="btn blue" disabled={!canSave} onClick={save}>{IS_MAC ? "Save to Keychain" : "Save"}</button></div>
      </div>
    </div>
  );
}
