// Add Product v2 (design-preview/add-product-v2.html): find a product (search WordPress.org, every product of a
// WordPress.org username, or a dropped folder or ZIP), review the detected setup, and add one or several in the
// background. Checkout, adding and saving reuse the commands of the original Add Product flow.
import { useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { addApi, AddSource, errorText, FoundProduct, IdentifiedPath, ProductType, productsApi, ReleaseMode, SetupSuggestion } from "../api";
import { claimDrops } from "../components/dropGuard";
import type { Notice } from "./ProductActions";

type Tab = "search" | "mine" | "folder";
type Step = "find" | "setup" | "bulk" | "progress";

/** A product picked to add. */
interface Pick {
  slug: string;
  productType: ProductType;
  name: string;
  icon?: string | null;
  version?: string | null;
  activeInstalls?: number | null;
  /** From a dropped development folder. */
  development?: string;
  /** From a dropped working copy. */
  workingCopy?: string;
}

/** The setup as it will be saved (suggestion, then the user's changes). */
interface Setup extends SetupSuggestion { password: string }

type Progress = { slug: string; state: "waiting" | "running" | "done" | "failed"; label: string; productId?: string };

const MODE_NAME: Record<string, string> = { assisted: "Assisted", dryRun: "Dry Run", automatic: "Automatic" };
const installs = (n?: number | null) => (n == null ? "" : n < 10 ? "fewer than 10 active installs" : `${n.toLocaleString()}+ active installs`);
const home = (path?: string | null) => path?.replace(/^\/Users\/[^/]+/, "~") ?? "";

/** `wordpress.org/plugins/x`, `plugins.svn.wordpress.org/x/…` or a bare slug → the slug and type. */
function parseDirectInput(text: string): { slug: string; productType: ProductType } | undefined {
  const t = text.trim();
  const page = /wordpress\.org\/(plugins|themes)\/([a-z0-9][a-z0-9_-]*)/i.exec(t);
  if (page) return { slug: page[2].toLowerCase(), productType: page[1].toLowerCase() === "plugins" ? "plugin" : "theme" };
  const svn = /(plugins|themes)\.svn\.wordpress\.org\/([a-z0-9][a-z0-9_-]*)/i.exec(t);
  if (svn) return { slug: svn[2].toLowerCase(), productType: svn[1].toLowerCase() === "plugins" ? "plugin" : "theme" };
  return undefined;
}

function Icon({ src, size = 38 }: { src?: string | null; size?: number }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <div className="ph" style={{ width: size, height: size, borderRadius: size * 0.24 }} />;
  return <img src={src} alt="" style={{ width: size, height: size, borderRadius: size * 0.24 }} onError={() => setFailed(true)} />;
}

export function AddProductSheet({ initialPath, onClose, onManual, onAdded, notify }: {
  /** A folder or ZIP dropped on the sidebar opens straight on Folder or ZIP. */
  initialPath?: string;
  onClose: () => void;
  onManual: () => void;
  /** Called after each product is added; the last one is opened when adding finishes in the window. */
  onAdded: (productId: string, open: boolean) => void;
  notify: (notice: Notice | undefined) => void;
}) {
  const [step, setStep] = useState<Step>("find");
  const [tab, setTab] = useState<Tab>(initialPath ? "folder" : "search");
  const [single, setSingle] = useState<Pick>();
  const [picked, setPicked] = useState<Map<string, Pick>>(new Map());
  const [progress, setProgress] = useState<Progress[]>([]);
  const background = useRef(false);

  // While this sheet is open it takes dropped files.
  useEffect(() => { claimDrops(true); return () => claimDrops(false); }, []);

  const choose = (p: Pick) => { setSingle(p); setStep("setup"); };
  const order: Step[] = ["find", step === "bulk" ? "bulk" : "setup", "progress"];
  const at = order.indexOf(step);

  async function run(items: { pick: Pick; setup: Setup }[]) {
    setStep("progress");
    const list: Progress[] = items.map((i) => ({ slug: i.pick.slug, state: "waiting", label: "Waiting" }));
    setProgress(list);
    const update = (i: number, patch: Partial<Progress>) => {
      list[i] = { ...list[i], ...patch };
      setProgress([...list]);
      if (background.current) {
        const done = list.filter((p) => p.state === "done" || p.state === "failed").length;
        notify({ text: `Adding products: ${done} of ${list.length} done${patch.label ? ` · ${items[i].pick.name.split(" – ")[0]}: ${patch.label}` : ""}`, busy: done < list.length });
      }
    };
    let password = items.find((i) => i.setup.password)?.setup.password ?? "";
    for (const [i, { pick, setup }] of items.entries()) {
      try {
        update(i, { state: "running", label: "Finding it on WordPress.org…" });
        const found = await productsApi.findRepository(pick.slug, pick.productType);
        const source: AddSource = setup.existingCheckout
          ? { kind: "existing", repository: found.repository, productType: pick.productType, path: setup.destination }
          : { kind: "checkout", repository: found.repository, productType: pick.productType, destination: setup.destination };
        update(i, { label: setup.existingCheckout ? "Reading the working copy…" : "Checking out trunk and the tag list…" });
        const id = await productsApi.add(source, setup.username ?? "", password);
        password = ""; // The saved password is shared by the account's other products.
        update(i, { label: "Saving the settings…", productId: id });
        const draft = await productsApi.draft(id);
        draft.product.localDevelopmentPath = setup.developmentFolder || undefined;
        if (pick.productType === "plugin") draft.product.assetsPath = setup.assetsFolder || undefined;
        draft.product.buildCommand = setup.buildCommand?.trim() || undefined;
        if (setup.github) draft.githubText = setup.github;
        if (setup.releaseMode) draft.product.releaseMode = setup.releaseMode;
        const saved = await productsApi.save(draft, "");
        const problems = saved.issues.filter((x) => x.isError).map((x) => x.message);
        update(i, { state: "done", label: problems.length ? `Added; settings to check: ${problems.join("; ")}` : "Added" });
        onAdded(id, false);
      } catch (e) {
        update(i, { state: "failed", label: errorText(e) });
      }
    }
    const failed = list.filter((p) => p.state === "failed").length;
    if (background.current) notify({ text: failed ? `Added ${list.length - failed} of ${list.length} products. ${failed} failed; add ${failed === 1 ? "it" : "them"} again from Add Product.` : `Added ${list.length} product${list.length === 1 ? "" : "s"}.`, error: failed > 0 });
  }

  const finished = progress.length > 0 && progress.every((p) => p.state === "done" || p.state === "failed");
  const lastAdded = [...progress].reverse().find((p) => p.state === "done" && p.productId);

  return (
    <div className="scrim" onClick={() => step !== "progress" && onClose()}>
      <div className="ap2 sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2>{step === "find" ? "Add Plugins or Themes" : step === "setup" ? `Set Up ${single?.name.split(" – ")[0] ?? ""}` : step === "bulk" ? `Set Up ${picked.size} Products` : "Adding Products"}</h2>
          <div className="steps">{["Find", "Set up", "Add"].map((label, i) => (
            <span key={label} style={{ display: "contents" }}>{i > 0 && <span>›</span>}<span className={at === i ? "on" : at > i ? "done" : ""}>{at > i ? "✓ " : ""}{label}</span></span>
          ))}</div>
        </div>
        {step === "find" && (
          <div className="seg">{([["search", "Search WordPress.org"], ["mine", "My Plugins & Themes"], ["folder", "Folder or ZIP"]] as [Tab, string][]).map(([k, l]) =>
            <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}</div>
        )}
        {step === "find" && tab === "search" && <SearchTab onChoose={choose} onManual={onManual} onClose={onClose} />}
        {step === "find" && tab === "mine" && <MineTab picked={picked} setPicked={setPicked} onManual={onManual} onClose={onClose} onNext={() => setStep("bulk")} />}
        {step === "find" && tab === "folder" && <FolderTab initialPath={initialPath} onChoose={choose} onManual={onManual} onClose={onClose} />}
        {step === "setup" && single && <SetupStep pick={single} onBack={() => setStep("find")} onClose={onClose} onAdd={(setup) => run([{ pick: single, setup }])} />}
        {step === "bulk" && <BulkStep picks={[...picked.values()]} onBack={() => setStep("find")} onClose={onClose} onAdd={run} />}
        {step === "progress" && (
          <>
            <div className="sheet-body"><div className="prog">
              {progress.map((p) => {
                const pick = single && progress.length === 1 ? single : picked.get(p.slug);
                return (
                  <div className="pitem" key={p.slug}>
                    <Icon src={pick?.icon} />
                    <div style={{ minWidth: 0 }}><div style={{ fontWeight: 600 }}>{pick?.name.split(" – ")[0] ?? p.slug}</div>
                      <div className="muted selectable" style={{ fontSize: 11.5, color: p.state === "failed" ? "var(--red)" : undefined }}>
                        {p.state === "running" && <span className="spinner" />} {p.state === "done" ? "✓ " : ""}{p.label}</div></div>
                    <div className={`bar ${p.state === "done" ? "done" : ""}`}><i style={{ width: p.state === "done" || p.state === "failed" ? "100%" : p.state === "running" ? "55%" : "0%", background: p.state === "failed" ? "var(--red)" : undefined }} /></div>
                  </div>
                );
              })}
            </div>
              {!finished && <p className="muted" style={{ marginTop: 12, fontSize: 12 }}>You can close this window; adding continues and each product appears in the sidebar when it's ready.</p>}
            </div>
            <div className="sheet-foot"><span className="spacer" />
              {!finished && <button className="btn" onClick={() => { background.current = true; notify({ text: "Adding products in the background…", busy: true }); onClose(); }}>Run in Background</button>}
              {finished && <button className="btn" onClick={onClose}>Close</button>}
              <button className="btn blue" disabled={!lastAdded} onClick={() => { if (lastAdded?.productId) onAdded(lastAdded.productId, true); onClose(); }}>
                {lastAdded ? `Open ${(single && progress.length === 1 ? single : picked.get(lastAdded.slug))?.name.split(" – ")[0] ?? "Product"}` : "Open"}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Foot({ onManual, onClose, children }: { onManual?: () => void; onClose: () => void; children?: React.ReactNode }) {
  return (
    <div className="sheet-foot">
      {onManual && <button className="link" onClick={onManual}>Set Up Manually…</button>}
      <span className="spacer" />
      <button className="btn" onClick={onClose}>Cancel</button>
      {children}
    </div>
  );
}

function Row({ p, right, selected, onClick }: { p: FoundProduct | Pick; right: React.ReactNode; selected?: boolean; onClick?: () => void }) {
  const added = "added" in p && p.added;
  return (
    <div className={`item ${added ? "added" : "pick"} ${selected ? "sel" : ""}`} onClick={added ? undefined : onClick}>
      <Icon src={p.icon} />
      <div style={{ minWidth: 0 }}><div className="n">{p.name}</div>
        <div className="s"><span className="mono">{p.slug}</span>{p.productType === "theme" ? " · theme" : ""}{p.version ? ` · ${p.version}` : ""}{p.activeInstalls != null ? ` · ${installs(p.activeInstalls)}` : ""}</div></div>
      <div className="r">{right}</div>
    </div>
  );
}

function SearchTab({ onChoose, onManual, onClose }: { onChoose: (p: Pick) => void; onManual: () => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [state, setState] = useState<{ loading?: boolean; results?: FoundProduct[]; error?: string }>({});
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  // Search as you type, a moment after the last key.
  useEffect(() => {
    const direct = parseDirectInput(query);
    const term = direct?.slug ?? query.trim();
    if (term.length < 2) { setState({}); return; }
    setState((s) => ({ ...s, loading: true }));
    let live = true;
    const timer = setTimeout(() => {
      addApi.search(term).then(
        (results) => live && setState({ results: direct ? results.filter((r) => r.slug === direct.slug && r.productType === direct.productType).concat(results.filter((r) => r.slug !== direct.slug)) : results }),
        (e) => live && setState({ error: errorText(e) }));
    }, 350);
    return () => { live = false; clearTimeout(timer); };
  }, [query]);
  const direct = parseDirectInput(query);
  return (
    <>
      <div className="sheet-body">
        <label className="search"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5}><path d="M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM10.5 10.5 14 14" /></svg>
          <input ref={input} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search WordPress.org, or paste a slug, plugin page or SVN URL"
            onKeyDown={(e) => { if (e.key === "Enter" && state.results?.[0] && !state.results[0].added) onChoose(state.results[0]); }} /></label>
        <div className="hint">Plugins and themes, by name or slug. Pasting <span className="mono">wordpress.org/plugins/…</span> or <span className="mono">plugins.svn.wordpress.org/…</span> goes straight to that product.</div>
        {state.loading && !state.results && <p className="muted"><span className="spinner" /> Searching WordPress.org…</p>}
        {state.error && <p className="selectable" style={{ color: "var(--red)" }}>Couldn't search WordPress.org: {state.error}</p>}
        {state.results && (
          <div className="list">
            {state.results.length === 0
              ? <div className="item"><div className="muted">Nothing on WordPress.org matches “{direct?.slug ?? query}”. Check the slug, or add a product that isn't in the directory yet with <button className="link" onClick={onManual}>Set Up Manually…</button></div></div>
              : state.results.map((p) => <Row key={`${p.productType}:${p.slug}`} p={p} onClick={() => onChoose(p)}
                right={p.added ? <span className="tag gray">Already in ReleaseDock</span> : <button className="btn sm blue" onClick={(e) => { e.stopPropagation(); onChoose(p); }}>Add…</button>} />)}
          </div>
        )}
      </div>
      <Foot onManual={onManual} onClose={onClose} />
    </>
  );
}

function MineTab({ picked, setPicked, onManual, onClose, onNext }: {
  picked: Map<string, Pick>; setPicked: (m: Map<string, Pick>) => void; onManual: () => void; onClose: () => void; onNext: () => void;
}) {
  const [username, setUsername] = useState("");
  const [fromProducts, setFromProducts] = useState(false);
  const [state, setState] = useState<{ loading?: boolean; results?: FoundProduct[]; error?: string }>({});
  useEffect(() => {
    addApi.account().then((a) => { if (a.username) { setUsername(a.username); setFromProducts(true); load(a.username); } }, () => {});
  }, []);
  function load(name = username) {
    if (!name.trim()) return;
    setState({ loading: true });
    addApi.author(name).then((results) => setState({ results }), (e) => setState({ error: errorText(e) }));
  }
  const fresh = state.results?.filter((p) => !p.added) ?? [];
  const toggle = (p: FoundProduct) => {
    const next = new Map(picked);
    const key = `${p.productType}:${p.slug}`;
    if (next.has(key)) next.delete(key); else next.set(key, p);
    setPicked(next);
  };
  const sorted = state.results ? [...fresh, ...state.results.filter((p) => p.added)] : [];
  return (
    <>
      <div className="sheet-body">
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 10 }}>
          <span className="muted">WordPress.org username</span>
          <input className="field" value={username} style={{ width: 180 }} onChange={(e) => { setUsername(e.target.value); setFromProducts(false); }} onKeyDown={(e) => e.key === "Enter" && load()} />
          {fromProducts ? <span className="tag green">✓ from your products</span> : <button className="btn sm" onClick={() => load()}>Show</button>}
          <span className="spacer" style={{ flex: 1 }} />
          {fresh.length > 0 && <button className="link" onClick={() => setPicked(new Map(fresh.map((p) => [`${p.productType}:${p.slug}`, p])))}>Select all {fresh.length} new</button>}
        </div>
        {state.loading && <p className="muted"><span className="spinner" /> Asking WordPress.org…</p>}
        {state.error && <p className="selectable" style={{ color: "var(--red)" }}>Couldn't ask WordPress.org: {state.error}</p>}
        {state.results && (
          <>
            <div className="banner"><span><b>{state.results.length} product{state.results.length === 1 ? "" : "s"}</b> on WordPress.org · <b>{state.results.length - fresh.length}</b> already in ReleaseDock · <b>{fresh.length}</b> not added yet</span></div>
            {state.results.length === 0
              ? <p className="muted">WordPress.org lists no plugins or themes for “{username}”. The username is the one in your profile URL (profiles.wordpress.org/<i>username</i>).</p>
              : <div className="list">{sorted.map((p) => {
                const key = `${p.productType}:${p.slug}`;
                return <Row key={key} p={p} selected={picked.has(key)} onClick={() => toggle(p)}
                  right={p.added ? <span className="tag gray">Already in ReleaseDock</span> : <input type="checkbox" checked={picked.has(key)} onChange={() => toggle(p)} onClick={(e) => e.stopPropagation()} aria-label={`Add ${p.name}`} />} />;
              })}</div>}
          </>
        )}
        {!state.results && !state.loading && !state.error && <p className="muted">Enter the WordPress.org username you publish with to list every plugin and theme it owns.</p>}
      </div>
      <Foot onManual={onManual} onClose={onClose}>
        <button className="btn blue" disabled={picked.size === 0} onClick={onNext}>Add {picked.size} Product{picked.size === 1 ? "" : "s"}…</button>
      </Foot>
    </>
  );
}

function FolderTab({ initialPath, onChoose, onManual, onClose }: { initialPath?: string; onChoose: (p: Pick) => void; onManual: () => void; onClose: () => void }) {
  const [over, setOver] = useState(false);
  const [items, setItems] = useState<{ path: string; id?: IdentifiedPath; found?: FoundProduct; error?: string }[]>([]);
  async function identify(path: string) {
    setItems((list) => [{ path }, ...list.filter((i) => i.path !== path)]);
    try {
      const id = await addApi.identify(path);
      let found: FoundProduct | undefined;
      if (id.slug) found = (await addApi.search(id.slug).catch(() => [] as FoundProduct[])).find((r) => r.slug === id.slug && r.productType === id.productType);
      setItems((list) => list.map((i) => (i.path === path ? { path, id, found } : i)));
    } catch (e) {
      setItems((list) => list.map((i) => (i.path === path ? { path, error: errorText(e) } : i)));
    }
  }
  useEffect(() => { if (initialPath) identify(initialPath); }, [initialPath]);
  useEffect(() => {
    const off = getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type === "over" || event.payload.type === "enter") setOver(true);
      else if (event.payload.type === "leave") setOver(false);
      else if (event.payload.type === "drop") { setOver(false); event.payload.paths.slice(0, 10).forEach(identify); }
    });
    return () => { off.then((f) => f()); };
  }, []);
  const pick = async (zip: boolean) => {
    const path = await open(zip ? { filters: [{ name: "ZIP archive", extensions: ["zip"] }] } : { directory: true });
    if (typeof path === "string") identify(path);
  };
  const describe = (i: { id?: IdentifiedPath }) => {
    const id = i.id;
    if (!id) return "Looking at it…";
    if (id.kind === "workingCopy") return `SVN working copy · r${id.revision ?? "?"} · ${id.repositoryUrl ?? ""}`;
    if (id.kind === "development") return `${id.productType === "theme" ? "Theme" : "Plugin"} folder · “${id.name ?? id.slug}” version ${id.version ?? "unknown"}`;
    if (id.kind === "zip") return `Release ZIP · folder “${id.slug ?? "?"}”`;
    return id.message ?? "Not a product folder";
  };
  return (
    <>
      <div className="sheet-body">
        <div className={`drop ${over ? "over" : ""}`}>
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.3}><path d="M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z" /></svg>
          <div style={{ fontWeight: 600 }}>Drop a folder or a ZIP here</div>
          <div className="muted" style={{ margin: "4px 0 12px" }}>A working copy you already checked out, your product's development folder, or a release ZIP.</div>
          <button className="btn" onClick={() => pick(false)}>Choose Folder…</button> <button className="btn" onClick={() => pick(true)}>Choose ZIP…</button>
        </div>
        {items.length > 0 && (
          <div className="detect"><div className="list">
            {items.map((i) => {
              const slug = i.id?.slug ?? undefined;
              const type = i.id?.productType ?? undefined;
              const usable = !!slug && !!type && (i.id?.kind !== "workingCopy" || !!i.id.repositoryUrl);
              const p: Pick = { slug: slug ?? i.path.split(/[\\/]/).pop() ?? i.path, productType: type ?? "plugin", name: i.found?.name ?? i.id?.name ?? slug ?? i.path,
                icon: i.found?.icon, version: i.found?.version ?? i.id?.version, activeInstalls: i.found?.activeInstalls,
                development: i.id?.kind === "development" ? i.path : undefined, workingCopy: i.id?.kind === "workingCopy" ? i.path : undefined };
              return (
                <div className="item" key={i.path}>
                  <Icon src={i.found?.icon} />
                  <div style={{ minWidth: 0 }}><div className="n mono" style={{ fontSize: 12 }}>{home(i.path)}</div>
                    <div className="s selectable" style={{ color: i.error ? "var(--red)" : undefined }}>{i.error ?? describe(i)}</div></div>
                  <div className="r">
                    {i.found?.added && <span className="tag gray">Already in ReleaseDock</span>}
                    {!i.found?.added && i.id && (i.found ? <span className="tag green">Found on WordPress.org as {i.found.slug}</span> : usable ? <span className="tag orange">Not found on WordPress.org</span> : null)}
                    {usable && !i.found?.added && <button className="btn sm blue" onClick={() => onChoose(p)}>Add…</button>}
                  </div>
                </div>
              );
            })}
          </div>
            <p className="faint" style={{ fontSize: 11.5, marginTop: 8 }}>Dropping a folder on the sidebar's + button does the same.</p></div>
        )}
      </div>
      <Foot onManual={onManual} onClose={onClose} />
    </>
  );
}

/** Folder pickers for the setup rows. */
async function chooseFolder(start?: string | null): Promise<string | undefined> {
  const path = await open({ directory: true, defaultPath: start ?? undefined });
  return typeof path === "string" ? path : undefined;
}

function SetupStep({ pick, onBack, onClose, onAdd }: { pick: Pick; onBack: () => void; onClose: () => void; onAdd: (setup: Setup) => void }) {
  const [setup, setSetup] = useState<Setup>();
  const [error, setError] = useState<string>();
  const [editing, setEditing] = useState<string>();
  useEffect(() => {
    addApi.suggest(pick.slug, pick.productType, pick.development).then((s) => {
      // A dropped working copy is used where it is.
      setSetup({ ...s, password: "", ...(pick.workingCopy ? { destination: pick.workingCopy, existingCheckout: true, destinationBusy: false } : {}) });
    }, (e) => setError(errorText(e)));
  }, [pick.slug, pick.productType]);
  const set = (patch: Partial<Setup>) => setSetup((s) => (s ? { ...s, ...patch } : s));
  const ok = <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><path d="M3 8.5 6.5 12 13 4.5" /></svg>;
  const dot = <svg viewBox="0 0 16 16" fill="currentColor"><circle cx="8" cy="8" r="3" /></svg>;
  const warn = <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.6}><path d="M8 2.5 14 13H2zM8 6.5v3M8 11.3v.2" /></svg>;
  const row = (state: "ok" | "opt" | "need", key: string, value: React.ReactNode, action?: React.ReactNode) => (
    <div className="srow"><span className={state}>{state === "ok" ? ok : state === "need" ? warn : dot}</span><span className="k">{key}</span><span className="v">{value}</span><span>{action}</span></div>
  );
  if (error) return <><div className="sheet-body"><p className="selectable" style={{ color: "var(--red)" }}>{error}</p></div><Foot onClose={onClose}><button className="btn" onClick={onBack}>Back</button></Foot></>;
  if (!setup) return <><div className="sheet-body"><p className="muted"><span className="spinner" /> Looking for the development folder, assets and build setup…</p></div><Foot onClose={onClose} /></>;
  const needsPassword = !!setup.username && !setup.passwordSaved;
  const blocked = setup.alreadyAdded ? "Already in ReleaseDock" : setup.destinationBusy ? "The working copy folder holds something else; choose another one." : undefined;
  return (
    <>
      <div className="sheet-body">
        <div className="hero"><Icon src={pick.icon} size={48} /><div><h3>{pick.name}</h3>
          <div className="s">{pick.productType === "plugin" ? "Plugin" : "Theme"} · {pick.slug}{pick.version ? ` · live ${pick.version}` : ""}{pick.activeInstalls != null ? ` · ${installs(pick.activeInstalls)}` : ""}</div></div></div>
        <div className="setup">
          {row(setup.destinationBusy ? "need" : "ok", "Working copy",
            <><span className="mono">{home(setup.destination)}</span><div className="sub">{setup.existingCheckout ? "Existing checkout of this product: used as it is" : setup.destinationBusy ? "This folder isn't empty and isn't a checkout of this product" : `New checkout: ${pick.productType === "plugin" ? "trunk in full and the list of tags" : "the current version"}`}</div></>,
            <button className="btn sm" onClick={async () => { const d = await chooseFolder(setup.destination); if (d) set({ destination: d, existingCheckout: false, destinationBusy: false }); }}>Change…</button>)}
          {row(setup.developmentFolder ? "ok" : "opt", "Development folder",
            setup.developmentFolder ? <><span className="mono">{home(setup.developmentFolder)}</span><div className="sub">Found on this computer{setup.developmentVersion ? ` · header says ${setup.developmentVersion}` : ""}</div></> : <span className="muted">Not found — optional; you can pick a ZIP or folder for each release</span>,
            <button className="btn sm" onClick={async () => { const d = await chooseFolder(setup.developmentFolder); if (d) { const s = await addApi.suggest(pick.slug, pick.productType, d).catch(() => undefined); set({ developmentFolder: d, ...(s ? { assetsFolder: s.assetsFolder, buildCommand: s.buildCommand, github: s.github, developmentVersion: s.developmentVersion } : {}) }); } }}>{setup.developmentFolder ? "Change…" : "Choose…"}</button>)}
          {pick.productType === "plugin" && row(setup.assetsFolder ? "ok" : "opt", "Assets folder",
            setup.assetsFolder ? <><span className="mono">{home(setup.assetsFolder)}</span><div className="sub">Banners and icons found · mirrored to /assets on release</div></> : <span className="muted">None — the directory's /assets stays as it is</span>,
            <button className="btn sm" onClick={async () => { const d = await chooseFolder(setup.assetsFolder ?? setup.developmentFolder); if (d) set({ assetsFolder: d }); }}>{setup.assetsFolder ? "Change…" : "Choose…"}</button>)}
          {row(setup.buildCommand ? "ok" : "opt", "Build command",
            editing === "build" ? <input className="field mono" style={{ width: "100%" }} autoFocus value={setup.buildCommand ?? ""} onChange={(e) => set({ buildCommand: e.target.value })} onBlur={() => setEditing(undefined)} onKeyDown={(e) => e.key === "Enter" && setEditing(undefined)} />
              : setup.buildCommand ? <><span className="mono">{setup.buildCommand}</span><div className="sub">From composer.json and package.json</div></> : <span className="muted">None — folders are released as they are</span>,
            <button className="btn sm" onClick={() => setEditing(editing === "build" ? undefined : "build")}>{editing === "build" ? "Done" : "Edit…"}</button>)}
          {row(setup.github ? "ok" : "opt", "GitHub",
            editing === "github" ? <input className="field mono" style={{ width: "100%" }} autoFocus placeholder="owner/repository" value={setup.github ?? ""} onChange={(e) => set({ github: e.target.value })} onBlur={() => setEditing(undefined)} onKeyDown={(e) => e.key === "Enter" && setEditing(undefined)} />
              : setup.github ? <>{setup.github.replace("https://github.com/", "")}<div className="sub">From the development folder's git remote</div></> : <span className="muted">Not connected</span>,
            <button className="btn sm" onClick={() => setEditing(editing === "github" ? undefined : "github")}>{editing === "github" ? "Done" : "Edit…"}</button>)}
          {row(setup.username && (setup.passwordSaved || setup.password) ? "ok" : "need", "WordPress.org account",
            editing === "account" || !setup.username ? <div style={{ display: "flex", gap: 6 }}>
              <input className="field" placeholder="Username" value={setup.username ?? ""} onChange={(e) => set({ username: e.target.value, passwordSaved: false })} />
              <input className="field" type="password" placeholder="SVN password (optional)" value={setup.password} onChange={(e) => set({ password: e.target.value })} /></div>
              : <>{setup.username}<div className="sub">{setup.passwordSaved ? `Uses the SVN password already saved for ${setup.username}` : needsPassword && !setup.password ? "No SVN password saved yet; ReleaseDock asks at the first release" : "The password is saved when the product is added"}</div></>,
            <button className="btn sm" onClick={() => setEditing(editing === "account" ? undefined : "account")}>{editing === "account" ? "Done" : "Change…"}</button>)}
          {row("opt", "Release mode",
            <select value={setup.releaseMode ?? "assisted"} onChange={(e) => set({ releaseMode: e.target.value as ReleaseMode })}>
              {Object.entries(MODE_NAME).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>,
            <span className="muted" style={{ fontSize: 11.5 }}>{setup.releaseMode ? "Same as your other products" : ""}</span>)}
        </div>
        <p className="faint" style={{ fontSize: 11.5, marginTop: 10 }}>Found automatically where possible; change anything now or later in Edit Product.</p>
      </div>
      <Foot onClose={onClose}>
        <button className="btn" onClick={onBack}>Back</button>
        <button className="btn blue" disabled={!!blocked} title={blocked} onClick={() => onAdd(setup)}>Add {pick.name.split(" – ")[0]}</button>
      </Foot>
    </>
  );
}

function BulkStep({ picks, onBack, onClose, onAdd }: { picks: Pick[]; onBack: () => void; onClose: () => void; onAdd: (items: { pick: Pick; setup: Setup }[]) => void }) {
  const [setups, setSetups] = useState<Record<string, Setup | string>>({});
  const [password, setPassword] = useState("");
  useEffect(() => {
    for (const p of picks) {
      addApi.suggest(p.slug, p.productType).then(
        (s) => setSetups((m) => ({ ...m, [p.slug]: { ...s, password: "" } })),
        (e) => setSetups((m) => ({ ...m, [p.slug]: errorText(e) })));
    }
  }, [picks.map((p) => p.slug).join(",")]);
  const ready = picks.every((p) => typeof setups[p.slug] === "object");
  const account = useMemo(() => Object.values(setups).find((s): s is Setup => typeof s === "object"), [setups]);
  const busy = picks.filter((p) => { const s = setups[p.slug]; return typeof s === "object" && (s.destinationBusy || s.alreadyAdded); });
  const chooseDev = async (slug: string) => {
    const current = setups[slug];
    if (typeof current !== "object") return;
    const d = await chooseFolder(current.developmentFolder);
    if (!d) return;
    const pick = picks.find((p) => p.slug === slug)!;
    const s = await addApi.suggest(slug, pick.productType, d).catch(() => undefined);
    setSetups((m) => ({ ...m, [slug]: { ...(s ?? current), password: "", developmentFolder: d } }));
  };
  return (
    <>
      <div className="sheet-body">
        <div className="banner"><span>{account?.username
          ? <>All use the WordPress.org account <b>{account.username}</b>{account.passwordSaved ? " and its saved password" : ""}. Each gets a light checkout in <span className="mono">{home(account.destination.replace(/[\\/][^\\/]+$/, ""))}</span>.</>
          : <>Enter the WordPress.org account these products use.</>}</span></div>
        {account && !account.passwordSaved && (
          <div style={{ display: "flex", gap: 8, alignItems: "center", margin: "0 0 12px" }}><span className="muted">SVN password for {account.username ?? "the account"}</span>
            <input className="field" type="password" placeholder="Optional; asked at the first release otherwise" value={password} onChange={(e) => setPassword(e.target.value)} style={{ flex: 1 }} /></div>
        )}
        <div className="list" style={{ padding: "2px 0" }}><table><thead><tr><th>Product</th><th>Working copy</th><th>Development folder</th><th>Build</th></tr></thead><tbody>
          {picks.map((p) => {
            const s = setups[p.slug];
            return (
              <tr key={p.slug}>
                <td><div style={{ display: "flex", gap: 8, alignItems: "center" }}><Icon src={p.icon} size={24} /><span style={{ maxWidth: 200, overflow: "hidden", textOverflow: "ellipsis" }}>{p.name.split(" – ")[0]}</span></div></td>
                {typeof s === "string" ? <td colSpan={3} className="selectable" style={{ color: "var(--red)" }}>{s}</td>
                  : !s ? <td colSpan={3} className="muted"><span className="spinner" /> Looking…</td>
                  : <>
                    <td className="mono" title={s.destination}>{s.alreadyAdded ? <span className="tag gray">already added</span> : s.destinationBusy ? <span className="tag orange" title="This folder isn't empty and isn't a checkout of this product">folder in use</span> : s.existingCheckout ? <span className="tag blue">existing checkout</span> : home(s.destination).split("/").slice(-2).join("/")}</td>
                    <td>{s.developmentFolder ? <><span className="mono">{home(s.developmentFolder).split("/").slice(-2).join("/")}</span> <span className="tag green">found</span></> : <><span className="tag orange">not found</span> <button className="link" onClick={() => chooseDev(p.slug)}>Choose…</button></>}</td>
                    <td>{s.buildCommand ? <span className="mono">{s.buildCommand.length > 22 ? s.buildCommand.slice(0, 20) + "…" : s.buildCommand}</span> : <span className="faint">—</span>}</td>
                  </>}
              </tr>
            );
          })}
        </tbody></table></div>
        {busy.length > 0 && <p className="muted" style={{ fontSize: 12, marginTop: 10, color: "var(--orange)" }}>{busy.length} product{busy.length === 1 ? " is" : "s are"} skipped: already added, or its working copy folder holds something else.</p>}
        <p className="faint" style={{ fontSize: 11.5, marginTop: 10 }}>A development folder is optional: without one you release from a ZIP or folder you pick each time.</p>
      </div>
      <Foot onClose={onClose}>
        <button className="btn" onClick={onBack}>Back</button>
        <button className="btn blue" disabled={!ready || picks.length === busy.length} onClick={() => onAdd(picks.filter((p) => !busy.includes(p)).map((p) => ({ pick: p, setup: { ...(setups[p.slug] as Setup), password } })))}>
          Add {picks.length - busy.length} Product{picks.length - busy.length === 1 ? "" : "s"}</button>
      </Foot>
    </>
  );
}
