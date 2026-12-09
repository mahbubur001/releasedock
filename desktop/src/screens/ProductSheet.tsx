// Add Product and Edit Product (design-preview/product-sheet.html), ported from the Swift app's
// AddProductView and ProductEditorView. Messages are copied from Swift.
import { KeyboardEvent, ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { checkSvnUsername } from "../components/svnUsername";
import { useSvnUsername } from "../components/useSvnUsername";
import {
  AddSource, EditableProduct, ProductDraft, ProductIssue, productsApi, ProductType, ReleaseMode, Repository, WorkingCopyInfo,
} from "../api";

export type SheetRequest =
  | { kind: "add"; screen?: "chooser" | "checkout" | "existing" | "manual"; path?: string }
  | { kind: "edit"; productId: string };

type Screen = "chooser" | "checkout" | "existing" | "manual" | "edit";

export function ProductSheet({ request, platform, onClose, onSaved }: {
  request: SheetRequest;
  platform?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [screen, setScreen] = useState<Screen>(request.kind === "edit" ? "edit" : request.screen ?? "chooser");
  const [working, setWorking] = useState(false);
  const [activity, setActivity] = useState<string>();
  const [error, setError] = useState<string>();
  const add = useAddFlow();
  const editor = useEditor(request.kind === "edit" ? request.productId : undefined, screen === "manual" || screen === "edit");
  const mac = platform === "macos";

  /** Runs one step with the footer's progress text; errors go to the footer (Swift `run`). */
  const run = useCallback(async (message: string, body: () => Promise<void>) => {
    setWorking(true);
    setActivity(message);
    setError(undefined);
    try {
      await body();
    } catch (e) {
      setError(String(e));
    } finally {
      setWorking(false);
      setActivity(undefined);
    }
  }, []);

  useEffect(() => {
    if (request.kind === "add" && request.screen === "existing" && request.path) {
      add.useExisting(request.path, run);
    }
    // Only for the debug launch hook: run once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const title = { chooser: "Add Product", checkout: "Check Out from SVN Server", existing: "Use Existing Working Copy", manual: "Set Up Manually", edit: `Edit ${editor.draft?.product.name || "Product"}` }[screen];

  const primary = (() => {
    switch (screen) {
      case "checkout":
        return { label: "Check Out & Add", disabled: !add.found || !add.destination || !!checkSvnUsername(add.username).error };
      case "existing":
        return { label: "Add Product", disabled: !add.existing || !!checkSvnUsername(add.username).error };
      case "manual":
      case "edit":
        return {
          label: screen === "edit" ? "Save" : "Add Product",
          disabled: !editor.draft?.product.name || !editor.draft?.product.slug || !!checkSvnUsername(editor.draft?.product.svnUsername ?? "").error,
        };
      default:
        return undefined;
    }
  })();

  const submit = async () => {
    if (!primary || primary.disabled || working) return;
    if (screen === "manual" || screen === "edit") {
      if (await editor.save()) onSaved();
      return;
    }
    let added = false;
    await run(screen === "checkout" ? "Checking out…" : "Adding product…", async () => {
      const source = add.source(screen);
      if (!source) return;
      await productsApi.add(source, add.username, add.password);
      add.setPassword("");
      added = true;
    });
    if (added) onSaved();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !working) onClose();
    if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT" && !(e.target as HTMLElement).dataset.ownEnter) submit();
  };

  const tall = screen === "manual" || screen === "edit";
  return (
    <div className={`psheet-scrim ${mac ? "mac" : "other"}`} onKeyDown={onKeyDown}>
      <div className={`psheet grouped ${tall ? "tall" : ""}`} role="dialog" aria-label={title}>
        <div className="psheet-head">
          {(screen === "checkout" || screen === "existing" || screen === "manual") && (
            <button className="back" title="Back" disabled={working} onClick={() => { setScreen("chooser"); setError(undefined); }}>
              <svg width="10" height="14" viewBox="0 0 10 14" fill="none" stroke="currentColor" strokeWidth="2"><path d="M8 1 2 7l6 6" /></svg>
            </button>
          )}
          <h2>{title}</h2>
        </div>
        <div className="psheet-body">
          {screen === "chooser" && <Chooser onChoose={setScreen} />}
          {screen === "checkout" && <Checkout add={add} run={run} working={working} mac={mac} />}
          {screen === "existing" && <Existing add={add} run={run} working={working} mac={mac} />}
          {(screen === "manual" || screen === "edit") && (editor.draft ? <Editor editor={editor} mac={mac} />
            : <div className="group" aria-busy="true"><div className="waiting-rows">{[120, 90, 140, 110].map((w, i) => (
              <div key={i} className="r"><span className="sk" style={{ width: w }} /><span className="sk" style={{ width: "45%", marginLeft: "auto" }} /></div>))}</div></div>)}
        </div>
        <div className="psheet-foot">
          {working ? (
            <span className="busy"><span className="spinner" />{activity ?? "Working…"}</span>
          ) : error ? (
            <span className="error selectable"><Warn />{error}</span>
          ) : null}
          <span className="spacer" />
          <button className="btn" onClick={onClose} disabled={working}>Cancel</button>
          {primary && <button className="btn blue" onClick={submit} disabled={primary.disabled || working}>{primary.label}</button>}
        </div>
        {editor.confirmAutomation && (
          <div className="alert-scrim">
            <div className="alert">
              <b>Enable automatic publishing?</b>
              <p>ReleaseDock will commit {editor.draft?.product.name || "this product"} to WordPress.org without asking, whenever all safety conditions hold.</p>
              <button className="btn blue" onClick={() => editor.answerAutomation(true)}>Enable Automatic Publishing</button>
              <button className="btn" onClick={() => editor.answerAutomation(false)}>Cancel</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// MARK: Add flow state (Swift AddProductModel)

type Run = (message: string, body: () => Promise<void>) => Promise<void>;

function useAddFlow() {
  const [type, setType] = useState<ProductType>("plugin");
  const [input, setInput] = useState("");
  const [found, setFound] = useState<Repository>();
  const [destination, setDestination] = useState("");
  const customized = useRef(false);
  const [selectedPath, setSelectedPath] = useState<string>();
  const [existing, setExisting] = useState<WorkingCopyInfo>();
  const [chosenType, setChosenType] = useState<ProductType>("plugin");
  const [serverStatus, setServerStatus] = useState<{ text: string; upToDate: boolean }>();
  const [checkingServer, setCheckingServer] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const latestPath = useRef<string | undefined>(undefined);

  const find = (run: Run) => {
    setFound(undefined);
    return run("Reading the repository…", async () => {
      const result = await productsApi.findRepository(input, type);
      setFound(result.repository);
      if (result.repository.type) setType(result.repository.type);
      if (!customized.current) setDestination(result.destination);
    });
  };

  const chooseDestination = async () => {
    const folder = await open({ directory: true, canCreateDirectories: true, title: "Choose an empty folder for the SVN working copy." });
    if (typeof folder === "string") {
      setDestination(folder);
      customized.current = true;
    }
  };

  /** Reads the checkout locally first, then asks the server in the background (Swift `useExisting`). */
  const useExisting = async (path: string, run: Run) => {
    latestPath.current = path;
    setSelectedPath(path);
    setExisting(undefined);
    setServerStatus(undefined);
    let local: WorkingCopyInfo | undefined;
    await run("Reading the working copy…", async () => {
      local = await productsApi.readWorkingCopy(path);
      setExisting(local);
      if (local.repository.type) setChosenType(local.repository.type);
    });
    if (!local) return;
    setCheckingServer(true);
    setServerStatus({ text: "Checking the SVN server for the released version…", upToDate: false });
    try {
      const check = await productsApi.checkServer(local.repository, local.revision);
      if (latestPath.current !== path) return;
      setExisting((e) => (e && e.path === local!.path ? { ...e, repository: check.repository } : e));
      setServerStatus({ text: check.status, upToDate: check.upToDate });
    } finally {
      if (latestPath.current === path) setCheckingServer(false);
    }
  };

  const chooseExisting = async (run: Run) => {
    const folder = await open({ directory: true, title: "Select the root of an SVN checkout (the folder that contains trunk/ and tags/, or a theme's version folders)." });
    if (typeof folder === "string") await useExisting(folder, run);
  };

  const source = (screen: Screen): AddSource | undefined => {
    if (screen === "checkout" && found) return { kind: "checkout", repository: found, productType: found.type ?? type, destination };
    if (screen === "existing" && existing) return { kind: "existing", repository: existing.repository, productType: existing.repository.type ?? chosenType, path: existing.path };
    return undefined;
  };

  return {
    type, setType, input, setInput, found, destination, find, chooseDestination,
    selectedPath, existing, chosenType, setChosenType, serverStatus, checkingServer, useExisting, chooseExisting,
    username, setUsername, password, setPassword, source,
  };
}
type AddFlow = ReturnType<typeof useAddFlow>;

// MARK: Editor state (Swift ProductEditorModel)

function useEditor(productId: string | undefined, active: boolean) {
  const [draft, setDraft] = useState<ProductDraft>();
  const [password, setPassword] = useState("");
  const [issues, setIssues] = useState<ProductIssue[]>([]);
  const [checks, setChecks] = useState<{ id: string; title: string }[]>([]);
  const [confirmAutomation, setConfirmAutomation] = useState(false);
  const defaultsRequest = useRef(0);

  useEffect(() => {
    if (!active || draft) return;
    productsApi.draft(productId).then(setDraft, (e) => setIssues([{ field: "name", message: String(e), isError: true }]));
    productsApi.optionalChecks().then(setChecks);
  }, [active, draft, productId]);

  const update = (change: (d: ProductDraft) => ProductDraft) => setDraft((d) => (d ? change(d) : d));
  const setProduct = (change: Partial<EditableProduct>) => update((d) => ({ ...d, product: { ...d.product, ...change } }));

  /** Swift's onChange(slug/type) → fillDefaults(). Only the derived fields are taken from the
   *  answer, and only if the slug and type haven't changed again since. */
  const refreshDefaults = (next: ProductDraft) => {
    if (!next.isNew) return;
    const request = ++defaultsRequest.current;
    productsApi.fillDefaults(next).then((filled) => {
      if (request !== defaultsRequest.current) return;
      update((d) => d.product.slug !== next.product.slug || d.product.type !== next.product.type ? d : {
        ...d,
        svnURLText: filled.svnURLText,
        product: { ...d.product, workingCopyPath: filled.product.workingCopyPath, expectedHeaderName: filled.product.expectedHeaderName },
      });
    });
  };

  const setIdentity = (change: Partial<EditableProduct>) => {
    if (!draft) return;
    const next = { ...draft, product: { ...draft.product, ...change } };
    setDraft(next);
    refreshDefaults(next);
  };

  const detect = async () => {
    if (!draft) return;
    const folder = await open({ directory: true, canCreateDirectories: true, title: "Use Folder" });
    if (typeof folder === "string") setDraft(await productsApi.detect(draft, folder));
  };

  const chooseFolder = async (apply: (path: string) => void) => {
    const folder = await open({ directory: true, canCreateDirectories: true, title: "Use Folder" });
    if (typeof folder === "string") apply(folder);
  };

  const save = async () => {
    if (!draft) return false;
    try {
      const outcome = await productsApi.save(draft, password);
      setIssues(outcome.issues);
      if (outcome.saved) setPassword("");
      return outcome.saved;
    } catch (e) {
      setIssues([{ field: "name", message: String(e), isError: true }]);
      return false;
    }
  };

  const setAutomation = (on: boolean) => (on ? setConfirmAutomation(true) : setProduct({ automationEnabled: false }));
  const answerAutomation = (yes: boolean) => {
    setConfirmAutomation(false);
    if (yes) setProduct({ automationEnabled: true });
  };

  return {
    draft, update, setProduct, setIdentity, detect, chooseFolder, password, setPassword, issues, checks, save,
    confirmAutomation, setAutomation, answerAutomation,
  };
}
type EditorState = ReturnType<typeof useEditor>;

// MARK: Screens

function Chooser({ onChoose }: { onChoose: (s: Screen) => void }) {
  return (
    <>
      <p className="lead">Connect a WordPress.org plugin or theme. ReleaseDock reads the name, type, slug and current version from SVN automatically.</p>
      <Choice title="Check out from SVN server" detail="Enter the slug or SVN URL. ReleaseDock creates a lightweight checkout (trunk and the latest version only)." onClick={() => onChoose("checkout")}
        icon={<><path d="M7 18h10a4 4 0 0 0 .5-8 6 6 0 0 0-11.5 1.5A3.3 3.3 0 0 0 7 18z" /><path d="M12 10v6M9.5 13.5 12 16l2.5-2.5" /></>} />
      <Choice title="Use an existing working copy" detail="Select a folder you already checked out with svn." onClick={() => onChoose("existing")}
        icon={<><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" /><circle cx="15" cy="13" r="2" /></>} />
      <Choice title="Set up manually" detail="Enter every setting yourself." onClick={() => onChoose("manual")}
        icon={<><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></>} />
    </>
  );
}

function Choice({ title, detail, icon, onClick }: { title: string; detail: string; icon: ReactNode; onClick: () => void }) {
  return (
    <button className="choice" onClick={onClick}>
      <span className="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">{icon}</svg></span>
      <div><b>{title}</b><span>{detail}</span></div>
      <span className="chev">›</span>
    </button>
  );
}

function Checkout({ add, run, working, mac }: { add: AddFlow; run: Run; working: boolean; mac: boolean }) {
  const r = add.found;
  return (
    <>
      <SecTitle icon={<><rect x="2" y="2.5" width="12" height="4" rx="1" /><rect x="2" y="9.5" width="12" height="4" rx="1" /></>}>Repository</SecTitle>
      <div className="group">
        <Row label="Type"><TypePicker value={add.type} onChange={add.setType} disabled={working} /></Row>
        <div className="row">
          <input className="field" aria-label="Slug or SVN URL" value={add.input} spellCheck={false} data-own-enter="1"
            placeholder={add.type === "plugin" ? "my-plugin or https://plugins.svn.wordpress.org/my-plugin" : "my-theme or https://themes.svn.wordpress.org/my-theme"}
            onChange={(e) => add.setInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add.input.trim() && !working && add.find(run)} />
          <button className="btn" disabled={!add.input.trim() || working} onClick={() => add.find(run)}>Find</button>
        </div>
      </div>
      {r && (
        <>
          <Detected repository={r} type={r.type ?? add.type} />
          <SecTitle icon={FOLDER}>Working copy</SecTitle>
          <div className="group">
            <div className="row"><span className="path mono" title={add.destination}>{LTR + add.destination}</span><button className="btn" onClick={add.chooseDestination}>Change…</button></div>
            <div className="note">Only trunk, the tag list and (for themes) the latest version are downloaded.</div>
          </div>
          <Credentials add={add} mac={mac} />
        </>
      )}
    </>
  );
}

function Existing({ add, run, working, mac }: { add: AddFlow; run: Run; working: boolean; mac: boolean }) {
  const wc = add.existing;
  return (
    <>
      <SecTitle icon={FOLDER}>Working copy</SecTitle>
      <div className="group">
        <div className="row">
          <span className="path mono" title={add.selectedPath}>{add.selectedPath ? LTR + add.selectedPath : "No folder selected"}</span>
          <button className="btn" disabled={working} onClick={() => add.chooseExisting(run)}>{add.selectedPath ? "Change…" : "Choose Folder…"}</button>
        </div>
      </div>
      {wc && (
        <>
          <Detected repository={wc.repository} type={wc.repository.type ?? add.chosenType} revision={wc.revision} />
          {add.serverStatus && (
            <div className="status-line">
              {add.checkingServer ? <span className="spinner" /> : add.serverStatus.upToDate
                ? <svg viewBox="0 0 16 16" className="ok"><circle cx="8" cy="8" r="7" fill="currentColor" /><path d="m4.8 8.2 2.1 2.1 4.3-4.5" stroke="#fff" strokeWidth="1.6" fill="none" /></svg>
                : <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><circle cx="8" cy="8" r="6.5" /><path d="M8 7v4M8 4.8v.1" /></svg>}
              {add.serverStatus.text}
            </div>
          )}
          {!wc.repository.type && (
            <div className="group" style={{ marginTop: 10 }}><Row label="Type"><TypePicker value={add.chosenType} onChange={add.setChosenType} /></Row></div>
          )}
          {wc.localChanges.length > 0 && (
            <div className="warn-line"><Warn />This working copy has {wc.localChanges.length} local change(s). Releases are blocked until they are committed or reverted.</div>
          )}
          <Credentials add={add} mac={mac} />
        </>
      )}
    </>
  );
}

function Detected({ repository: r, type, revision }: { repository: Repository; type?: ProductType; revision?: number }) {
  return (
    <>
      <SecTitle icon={<><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3.5 3.5" /></>}>Detected</SecTitle>
      <div className="group">
        <Kv k="Name">{r.productName ?? "Read after checkout"}</Kv>
        <Kv k="Type">{type ? (type === "plugin" ? "Plugin" : "Theme") : "Unknown"}</Kv>
        <Kv k="Slug" mono>{r.slug}</Kv>
        <Kv k="SVN URL" mono>{r.url}</Kv>
        <Kv k="Current version">{r.currentVersion ?? "None released yet"}</Kv>
        <Kv k={r.type === "theme" ? "Versions" : "Tags"}>{r.versions.length}</Kv>
        {revision !== undefined && <Kv k="Checked out at">r{revision}</Kv>}
        {r.notes.map((n) => <div className="note" key={n}>{n}</div>)}
      </div>
    </>
  );
}

function Credentials({ add, mac }: { add: AddFlow; mac: boolean }) {
  const user = useSvnUsername(add.username, add.setUsername);
  return (
    <>
      <SecTitle icon={<><circle cx="5.5" cy="8" r="3" /><path d="M8.5 8H14M12 8v2.5" /></>}>SVN credentials (optional)</SecTitle>
      <div className="group">
        <Row label="WordPress.org username"><input {...user.inputProps} placeholder="Case-sensitive" /></Row>
        {user.message && <div className={`note${user.error ? " error" : ""}`}>{user.message}</div>}
        <Row label="SVN password"><input className="field" type="password" value={add.password} onChange={(e) => add.setPassword(e.target.value)} /></Row>
        <div className="note">From your WordPress.org profile → Account &amp; Security → SVN credentials. Stored only in the {mac ? "macOS Keychain" : "system credential store"}; you can also add it later or rely on svn's cached login.</div>
      </div>
    </>
  );
}

function Editor({ editor, mac }: { editor: EditorState; mac: boolean }) {
  const d = editor.draft!;
  const p = d.product;
  const plugin = p.type === "plugin";
  const gh = p.githubRelease;
  const setGh = (change: Partial<NonNullable<typeof gh>>) => editor.setProduct({ githubRelease: { enabled: false, tagPrefix: "v", draft: false, ...gh, ...change } });
  const setValidation = (change: Partial<typeof p.validation>) => editor.setProduct({ validation: { ...p.validation, ...change } });
  const text = (value: string | undefined) => value ?? "";
  const user = useSvnUsername(text(p.svnUsername), (svnUsername) => editor.setProduct({ svnUsername }));
  return (
    <>
      <SecTitle>Identity</SecTitle>
      <div className="group">
        <Row label="Development folder">
          <input className="field" placeholder="Optional — used to detect the product" value={text(p.localDevelopmentPath)} onChange={(e) => editor.setProduct({ localDevelopmentPath: e.target.value })} />
          <button className="btn" onClick={editor.detect}>Choose…</button>
        </Row>
        {d.detectionMessage && <div className="note">{d.detectionMessage}</div>}
        <Row label="Type"><TypePicker value={p.type} disabled={!d.isNew} onChange={(type) => editor.setIdentity({ type })} /></Row>
        <Row label="Name"><input className="field" value={p.name} onChange={(e) => editor.setIdentity({ name: e.target.value })} /></Row>
        <Row label="Slug"><input className="field" spellCheck={false} value={p.slug} onChange={(e) => editor.setIdentity({ slug: e.target.value })} /></Row>
        <Row label={plugin ? "Expected “Plugin Name”" : "Expected “Theme Name”"} title="A package whose header name differs from this is blocked as a product mismatch.">
          <input className="field" value={p.expectedHeaderName} onChange={(e) => editor.setProduct({ expectedHeaderName: e.target.value })} />
        </Row>
        {plugin && <Row label="Main plugin file"><input className="field" placeholder="Auto-detect" spellCheck={false} value={text(p.mainPluginFile)} onChange={(e) => editor.setProduct({ mainPluginFile: e.target.value })} /></Row>}
      </div>

      <SecTitle>SVN</SecTitle>
      <div className="group">
        <Row label="Repository URL"><input className="field" placeholder="https://plugins.svn.wordpress.org/slug" spellCheck={false} value={d.svnURLText} onChange={(e) => editor.update((x) => ({ ...x, svnURLText: e.target.value }))} /></Row>
        <Row label="Working copy">
          <input className="field" spellCheck={false} value={p.workingCopyPath} onChange={(e) => editor.setProduct({ workingCopyPath: e.target.value })} />
          <button className="btn" onClick={() => editor.chooseFolder((path) => editor.setProduct({ workingCopyPath: path }))}>Choose…</button>
        </Row>
        <Row label="WordPress.org username"><input {...user.inputProps} placeholder="Case-sensitive" /></Row>
        {user.message && <div className={`note${user.error ? " error" : ""}`}>{user.message}</div>}
        <Row label="SVN password"><input className="field" type="password" placeholder={d.isNew ? "Optional" : "Leave empty to keep the stored password"} value={editor.password} onChange={(e) => editor.setPassword(e.target.value)} /></Row>
        <div className="note">Use the SVN password from your WordPress.org profile (Account &amp; Security → SVN credentials). It is stored only in the {mac ? "macOS Keychain" : "system credential store"}. Leave both empty if svn already has cached credentials.</div>
        <Row label={plugin ? "Download older tags" : "Download older versions"}><Switch on={!!p.downloadAllTags} onChange={(on) => editor.setProduct({ downloadAllTags: on })} /></Row>
        <div className="note">{plugin
          ? "Off: older tags stay as empty folders in the working copy. Releases never need their files. On: every tag is downloaded at the next Update (one copy of the plugin per tag)."
          : "Off: older versions stay as empty folders in the working copy. Releases never need their files. On: every version is downloaded at the next Update (one copy of the theme per version)."}</div>
        {plugin && (
          <Row label="Assets folder">
            <input className="field" placeholder="Optional — mirrored to /assets" value={text(p.assetsPath)} onChange={(e) => editor.setProduct({ assetsPath: e.target.value })} />
            <button className="btn" onClick={() => editor.chooseFolder((path) => editor.setProduct({ assetsPath: path }))}>Choose…</button>
          </Row>
        )}
        <Row label="GitHub repository"><input className="field" placeholder="Optional, owner/name" spellCheck={false} value={d.githubText} onChange={(e) => editor.update((x) => ({ ...x, githubText: e.target.value }))} /></Row>
      </div>

      <SecTitle>GitHub release</SecTitle>
      <div className="group">
        <Row label="Create a GitHub release after each version release" wide><Switch on={gh?.enabled ?? false} onChange={(enabled) => setGh({ enabled })} /></Row>
        {gh?.enabled && (
          <>
            <Row label="Tag prefix"><input className="field" placeholder="None" value={gh.tagPrefix} onChange={(e) => setGh({ tagPrefix: e.target.value })} /></Row>
            <Row label="Create as draft"><Switch on={gh.draft} onChange={(draft) => setGh({ draft })} /></Row>
          </>
        )}
        <div className="note">GitHub tags the released commit ({gh?.tagPrefix ?? "v"}1.2.0) and publishes the changelog entry with the exact ZIP sent to WordPress.org. Your local repository is not changed. Needs a folder release from Git, the commit pushed to GitHub, and a release token in Settings.</div>
      </div>

      <SecTitle>Build</SecTitle>
      <div className="group">
        <Row label="Build command">
          <textarea className="field" rows={1} spellCheck={false} placeholder="Optional, e.g. composer install --no-dev && npm run build" value={text(p.buildCommand)} onChange={(e) => editor.setProduct({ buildCommand: e.target.value })} />
        </Row>
        <div className="note">{mac ? "Runs in a login shell (zsh)" : "Runs in a shell (PowerShell on Windows, your login shell on Linux)"} on a copy of the folder before a folder release is inspected, so build output ships and your folder stays untouched. ZIP releases are used as they are.</div>
      </div>

      <SecTitle>Release</SecTitle>
      <div className="group">
        <Row label="Mode">
          <select className="field narrow" value={p.releaseMode} onChange={(e) => editor.setProduct({ releaseMode: e.target.value as ReleaseMode })}>
            <option value="dryRun">Dry Run</option>
            <option value="assisted">Assisted Release</option>
            <option value="automatic">Automatic Release</option>
          </select>
        </Row>
        {p.releaseMode === "automatic" && (
          <>
            <Row label="Allow automatic publishing" wide><Switch on={p.automationEnabled} onChange={editor.setAutomation} /></Row>
            <div className="note">Automatic publishing commits without confirmation only when every required check passes, the working copy is clean and current, the tag does not exist, credentials work and the preview is unchanged.</div>
          </>
        )}
      </div>

      <SecTitle>Validation</SecTitle>
      <div className="group">
        <Row label="Treat warnings as blocking" wide><Switch on={p.validation.blockOnWarnings} onChange={(v) => setValidation({ blockOnWarnings: v })} /></Row>
        <Row label="Require a changelog entry for the version" wide><Switch on={p.validation.requireChangelogEntry} onChange={(v) => setValidation({ requireChangelogEntry: v })} /></Row>
        <Row label="Require a clean Git working tree" wide><Switch on={p.validation.requireCleanGitTree} onChange={(v) => setValidation({ requireCleanGitTree: v })} /></Row>
        <Row label={`Package size warning: ${p.validation.packageSizeWarningMB} MB`} wide>
          <span className="stepper">
            <button aria-label="Decrease" onClick={() => setValidation({ packageSizeWarningMB: Math.max(1, p.validation.packageSizeWarningMB - 1) })}>−</button>
            <button aria-label="Increase" onClick={() => setValidation({ packageSizeWarningMB: Math.min(500, p.validation.packageSizeWarningMB + 1) })}>+</button>
          </span>
        </Row>
        {editor.checks.map((check) => {
          const on = !p.validation.disabledChecks.includes(check.id);
          return (
            <Row key={check.id} label={check.title} wide>
              <Switch on={on} onChange={(enable) => setValidation({
                disabledChecks: enable ? p.validation.disabledChecks.filter((c) => c !== check.id) : [...p.validation.disabledChecks, check.id],
              })} />
            </Row>
          );
        })}
        <div className="row"><div className="lbl wide" id="exclusion-patterns-label">Exclusion patterns (one per line, .distignore syntax)</div></div>
        <div className="row"><textarea className="field" rows={3} aria-labelledby="exclusion-patterns-label" spellCheck={false} value={d.excludePatternsText} onChange={(e) => editor.update((x) => ({ ...x, excludePatternsText: e.target.value }))} /></div>
      </div>

      {editor.issues.length > 0 && (
        <div className="group issues">
          {editor.issues.map((issue) => (
            <div key={issue.field + issue.message} className={`issue ${issue.isError ? "err" : "warn"}`}>
              {issue.isError
                ? <svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="currentColor" /><path d="m5.5 5.5 5 5M10.5 5.5l-5 5" stroke="#fff" strokeWidth="1.5" /></svg>
                : <Warn />}
              {issue.message}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// MARK: Pieces

/** Left-to-right mark: paths are shown right-to-left so a long path keeps its end visible; this
 *  keeps the leading "/" in place. */
const LTR = "\u200E";

const FOLDER = <path d="M2 4.5A1 1 0 0 1 3 3.5h3l1.5 1.5H13a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z" />;

function SecTitle({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    <div className="sec-title">
      {icon && <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4">{icon}</svg>}
      {children}
    </div>
  );
}

/** A labelled row. Its fields and switches are named by the label for screen readers (aria-labelledby). */
function Row({ label, wide, title, children }: { label: string; wide?: boolean; title?: string; children: ReactNode }) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelectorAll("input, textarea, select, [role=switch]").forEach((el) => {
      if (!el.hasAttribute("aria-label") && !el.hasAttribute("aria-labelledby")) el.setAttribute("aria-labelledby", id);
    });
  });
  return (
    <div className="row" title={title} ref={ref}>
      <div className={`lbl ${wide ? "wide" : ""}`} id={id}>{label}</div>
      <div className="val">{children}</div>
    </div>
  );
}

function Kv({ k, mono, children }: { k: string; mono?: boolean; children: ReactNode }) {
  return (
    <div className="row kv">
      <div className="lbl">{k}</div>
      <div className={`val selectable ${mono ? "mono" : ""}`}>{children}</div>
    </div>
  );
}

function TypePicker({ value, onChange, disabled }: { value: ProductType; onChange: (t: ProductType) => void; disabled?: boolean }) {
  return (
    <span className={`seg-ctl ${disabled ? "disabled" : ""}`}>
      {(["plugin", "theme"] as const).map((t) => (
        <button key={t} className={value === t ? "on" : ""} disabled={disabled} onClick={() => onChange(t)}>{t === "plugin" ? "Plugin" : "Theme"}</button>
      ))}
    </span>
  );
}

function Switch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return <button role="switch" aria-checked={on} className={`switch ${on ? "on" : ""}`} onClick={() => onChange(!on)} />;
}

function Warn() {
  return <svg width="14" height="14" viewBox="0 0 16 16" style={{ flex: "none" }}><path d="M8 1.5 15 14H1z" fill="currentColor" /><path d="M8 6v4M8 11.6v.1" stroke="#000" strokeWidth="1.5" /></svg>;
}
