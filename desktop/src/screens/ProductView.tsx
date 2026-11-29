import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api, Product, productsApi, ReleaseRow, ServerComparison, swiftDate } from "../api";
import { WorkingCopySection } from "./ProductTabs";
import { ProductIcon } from "../components/ProductIcon";
import { ago, stateLabel, stateTone } from "./format";

type Tab = "overview" | "activity" | "releases" | "files";

const IS_MAC = typeof navigator !== "undefined" && /Mac/.test(navigator.platform || navigator.userAgent);
const SHOW_IN = IS_MAC ? "Show in Finder" : /Win/.test(navigator.platform) ? "Show in Explorer" : "Show in Files";
const RUNNING = ["detected", "inspected", "validated", "staged", "publishing", "verifying"];
const modeName: Record<string, string> = { assisted: "Assisted", dryRun: "Dry Run", automatic: "Automatic" };

/** `/Users/me/x` → `~/x`, as Swift's `abbreviatingWithTildeInPath`. */
function tilde(path: string): string {
  const home = /^\/Users\/[^/]+/.exec(path)?.[0];
  return home ? "~" + path.slice(home.length) : path;
}

/** `https://github.com/radiustheme/booking` → `radiustheme/booking`. */
function githubPath(url: string): string {
  try { return new URL(url).pathname.replace(/^\/+|\/+$/g, ""); } catch { return url; }
}

export function ProductTabs({ tab, onChange }: { tab: Tab; onChange: (tab: Tab) => void }) {
  const tabs: [Tab, string][] = [["overview", "Overview"], ["activity", "Activity"], ["releases", "Releases"], ["files", "Files"]];
  return (
    <div className="seg">
      {tabs.map(([key, label]) => (
        <button key={key} className={tab === key ? "on" : ""} onClick={() => onChange(key)}>{label}</button>
      ))}
    </div>
  );
}

export function useProductTab() {
  return useState<Tab>("overview");
}

export function ProductView({ product, releases, tab, onEdit, onBump, onRestore, onDelete, onOpenHistory, onChanged, server, onCheckServer }: {
  product: Product;
  releases: ReleaseRow[];
  tab: Tab;
  onEdit?: () => void;
  onBump?: (folder: string) => void;
  onRestore?: () => void;
  onDelete?: () => void;
  /** Opens History with this release selected. */
  onOpenHistory?: (releaseId: string) => void;
  onChanged: () => void;
  server?: ServerComparison & { checkedAt: number };
  onCheckServer: () => void;
}) {
  // The WordPress.org banner on top of the header, as on the plugin's directory page.
  const [banner, setBanner] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setBanner(null);
    api.productBanner(product.id).then((url) => live && setBanner(url), () => {});
    return () => { live = false; };
  }, [product]);
  const [stored, setStored] = useState<boolean>();
  const refreshStored = () => productsApi.hasStoredPassword(product.id).then(setStored, () => setStored(undefined));
  // `product` is a new object after every reload, e.g. after Edit saved a new password.
  useEffect(() => { refreshStored(); }, [product]);
  // Remove Saved Password: the item belongs to the server and username, so say who else uses it.
  const [removing, setRemoving] = useState<{ sharing: string[]; error?: string }>();
  const askRemove = () => productsApi.sharingPassword(product.id).then((sharing) => setRemoving({ sharing }), () => setRemoving({ sharing: [] }));
  const remove = () => productsApi.removeStoredPassword(product.id).then(
    () => { setRemoving(undefined); refreshStored(); },
    (e) => setRemoving((r) => ({ sharing: r?.sharing ?? [], error: String(e) })));
  // Swift disables Restore while New Release is running a step.
  const releaseRunning = releases.some((r) => RUNNING.includes(r.state));
  if (tab !== "overview") {
    return (
      <div className="states" style={{ gridTemplateColumns: "1fr" }}>
        <div className="card state">
          <h4>{tab[0].toUpperCase() + tab.slice(1)} is coming next</h4>
          <p>This screen is being built from the approved Layout v2 design.</p>
        </div>
      </div>
    );
  }
  const last = product.lastSuccessfulRelease;
  return (
    <div className="pad">
      <div className={`card ${banner ? "has-banner" : ""}`}>
        {banner && <div className="banner"><img src={banner} alt="" /></div>}
        <div className="hero">
          <ProductIcon id={product.id} type={product.type} size={64} />
          <div>
            <h2 className="selectable">{product.name}</h2>
            <div className="meta">
              <span>{product.type === "plugin" ? "Plugin" : "Theme"} · {product.slug}</span>
              {product.currentVersion && <span className="tag green">● Live {product.currentVersion}</span>}
            </div>
          </div>
          <div className="big-ver">
            <div className="v">{product.currentVersion ?? "—"}</div>
            {last && <div className="l">Released {ago(swiftDate(last.date))}{last.revision ? ` · r${last.revision}` : ""}</div>}
          </div>
        </div>
      </div>
      <div className="product-stack">
        <div className="product-history">
          <div className="h-sec">History</div>
          <div className="card mini-feed">
            {releases.length === 0 && <div className="muted">No releases yet.</div>}
            {releases.slice(0, 6).map((r) => (
              <div className="row clickable" key={r.id} onClick={() => onOpenHistory?.(r.id)}>
                <span className="r">{r.version ?? "—"}</span>
                <div style={{ flex: 1 }}>
                  <span className={`tag ${stateTone(r.state)}`}>{stateLabel[r.state] ?? r.state}</span>
                  <div className="muted" style={{ fontSize: 11.5 }}>{r.committedRevision ? `r${r.committedRevision} · ` : ""}{ago(r.createdAt)}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
        <div>
          <div className="h-sec">Repository<span style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
            {onEdit && <button className="btn sm" onClick={onEdit}>Edit…</button>}
            {onDelete && <button className="btn sm danger" onClick={onDelete}>Delete Product…</button>}</span></div>
          <div className="card">
            <dl className="kv">
              <dt>SVN URL</dt>
              <dd><span className="mono selectable ell">{product.svnRepositoryURL}</span>
                <button className="btn sm" style={{ marginLeft: "auto", flex: "none" }} title="Copy" onClick={() => navigator.clipboard.writeText(product.svnRepositoryURL)}>Copy</button></dd>
              <dt>Working copy</dt>
              <dd><span className="mono selectable ell">{tilde(product.workingCopyPath)}</span>
                <button className="btn sm" style={{ marginLeft: "auto", flex: "none" }} onClick={() => api.openFolder(product.workingCopyPath).catch(() => {})}>{SHOW_IN}</button></dd>
              <dt>Development folder</dt>
              <dd>
                {product.localDevelopmentPath ? (
                  <>
                    <span className="mono selectable ell">{tilde(product.localDevelopmentPath)}</span>
                    {onBump && <button className="btn sm" style={{ marginLeft: "auto", flex: "none" }} onClick={() => onBump(product.localDevelopmentPath!)}>Bump Version…</button>}
                  </>
                ) : <span className="faint">Not set</span>}
              </dd>
              <dt>Credentials</dt>
              <dd>{product.svnUsername ?? "No username"}{stored === true
                ? <span style={{ color: "var(--green)", marginLeft: 6 }}>⚿ Saved in {IS_MAC ? "Keychain" : "credential store"}</span>
                : stored === false ? <span className="muted" style={{ marginLeft: 6 }}>· password not stored</span> : null}
                <span style={{ marginLeft: "auto", display: "flex", gap: 6, flex: "none" }}>
                  {onEdit && <button className="btn sm" title="Change the WordPress.org username or SVN password" onClick={onEdit}>Change…</button>}
                  {stored === true && <button className="btn sm danger" onClick={askRemove}>Remove Saved Password…</button>}
                </span></dd>
            </dl>
          </div>
          <WorkingCopySection key={product.id} product={product} onChanged={onChanged} onEdit={onEdit} server={server} onCheckServer={onCheckServer} />
          <div className="h-sec" style={{ marginTop: 14 }}>Release</div>
          <div className="card">
            <dl className="kv">
              <dt>Mode</dt>
              <dd>{modeName[product.releaseMode] ?? product.releaseMode}{product.releaseMode === "automatic" ? (product.automationEnabled ? " · allowed" : " · not allowed yet") : ""}</dd>
              {product.currentVersion && onRestore && (
                <>
                  <dt>Restore</dt>
                  <dd>
                    <span className="muted" style={{ flex: 1 }}>Problem in {product.currentVersion}? Ship an older version's code again as a new version.</span>
                    <button className="btn sm" style={{ flex: "none" }} disabled={releaseRunning} onClick={onRestore}>Restore Older Version…</button>
                  </dd>
                </>
              )}
              <dt>Build command</dt>
              <dd>{product.buildCommand?.trim() ? <span className="mono selectable">{product.buildCommand.trim()}</span> : <span className="faint">None — folders are released as they are</span>}</dd>
              {product.type === "plugin" && (
                <>
                  <dt>Assets folder</dt>
                  <dd>{product.assetsPath ? <span className="mono selectable ell">{tilde(product.assetsPath)}</span> : <span className="faint">Not synced</span>}</dd>
                </>
              )}
              <dt>GitHub</dt>
              <dd>{product.githubRepositoryURL
                ? <><button className="link web" onClick={() => openUrl(product.githubRepositoryURL!)}>{githubPath(product.githubRepositoryURL)} ↗</button>
                    {product.githubRelease?.enabled && <span className="tag green" style={{ marginLeft: "auto" }}>Releases {product.githubRelease.tagPrefix}&lt;version&gt;</span>}</>
                : <span className="faint">Not connected</span>}</dd>
            </dl>
          </div>
        </div>
      </div>
      {removing && (
        <div className="scrim" onClick={() => setRemoving(undefined)}>
          <div className="card sheet" onClick={(e) => e.stopPropagation()}>
            <h3>Remove the saved SVN password for “{product.svnUsername}”?</h3>
            <p className="muted">ReleaseDock will ask for it at the next commit. The username stays.</p>
            {removing.sharing.length > 0 && <p className="muted" style={{ marginTop: 8 }}>
              {listNames(removing.sharing)} {removing.sharing.length === 1 ? "uses" : "use"} the same password and will ask for it too.</p>}
            <p className="muted" style={{ marginTop: 8 }}>Subversion's own saved logins (in ~/.subversion/auth) aren't changed.</p>
            {removing.error && <p className="selectable" style={{ color: "var(--red)", marginTop: 8 }}>{removing.error}</p>}
            <div className="actions"><button className="btn" onClick={() => setRemoving(undefined)}>Cancel</button>
              <button className="btn danger" onClick={remove}>Remove Password</button></div>
          </div>
        </div>
      )}
    </div>
  );
}

/** “A”, “A and B”, “A, B and C”. */
function listNames(names: string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
