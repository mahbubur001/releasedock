// The product's Overview tab (design-preview/product-screen-v3.html): header with freshness, Needs attention,
// WordPress.org numbers, recent activity and releases, and the repository and release setup.
import { ReactNode, useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api, Product, productsApi, productTabs, ReleaseRow, screenApi, ServerComparison, swiftDate } from "../../api";
import { ProductIcon } from "../../components/ProductIcon";
import { Ago, Blank, count, directoryLinks, Ic, IconName, Skel, Spark, useAsync } from "./shared";

const IS_MAC = /Mac/.test(navigator.platform || navigator.userAgent);
const SHOW_IN = IS_MAC ? "Show in Finder" : /Win/.test(navigator.platform) ? "Show in Explorer" : "Show in Files";
const WAITING = ["previewed", "approved"];
const TERMINAL = ["completed", "failed", "cancelled"];
const modeName: Record<string, string> = { assisted: "Assisted", dryRun: "Dry Run", automatic: "Automatic" };

/** `/Users/me/x` → `~/x`. */
function tilde(path: string): string {
  const home = /^\/Users\/[^/]+/.exec(path)?.[0];
  return home ? "~" + path.slice(home.length) : path;
}

function githubPath(url: string): string {
  try { return new URL(url).pathname.replace(/^\/+|\/+$/g, ""); } catch { return url; }
}

export interface ProductStatus {
  localChanges: number;
  unread: number;
  workingCopyExists?: boolean;
  server?: ServerComparison & { checkedAt: number };
}

export type OverviewAction = "update" | "checkOut" | "newRelease" | "readmeUpdate" | "files" | "activity" | "releases" | "edit" | "remove" | "restore";

interface Props {
  product: Product;
  releases: ReleaseRow[];
  status: ProductStatus;
  onCheckServer: () => void;
  /** A check against WordPress.org is running. */
  checking?: boolean;
  onAction: (action: OverviewAction) => void;
  /** Continue a release waiting in New Release. */
  onOpenRelease: (releaseId: string) => void;
  onBump?: (folder: string) => void;
}

type Attention = { tone: "orange" | "blue" | "red" | "purple" | "green"; icon: IconName; title: string; text: string; action?: { label: string; run: () => void; web?: boolean; disabled?: string } };

export function ProductOverview({ product, releases, status, onCheckServer, checking, onAction, onOpenRelease, onBump }: Props) {
  const stats = useAsync(() => screenApi.directoryStats(product.id), product.id);
  const health = useAsync(() => screenApi.health(product.id), `${product.id}:${stats.data?.fetchedAt ?? ""}`);
  const recent = useAsync(() => productTabs.activity(product.id, 5), `${product.id}:${status.server?.checkedAt ?? ""}`);
  const tags = useAsync(() => productTabs.releasedVersions(product.id), `${product.id}:${product.currentVersion ?? ""}`);
  const [unread, setUnread] = useState<Set<number>>(new Set());
  useEffect(() => { productTabs.activityStatus(product.id).then((s) => setUnread(new Set(s.unread)), () => {}); }, [product.id, status.unread]);
  const [banner, setBanner] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setBanner(null);
    api.productBanner(product.id).then((url) => live && setBanner(url), () => {});
    return () => { live = false; };
  }, [product]);

  const links = directoryLinks(product.svnRepositoryURL);
  const info = stats.data?.data.info ?? undefined;
  const server = status.server;
  const offline = server?.problemKind === "network" || !!stats.data?.problem;
  const active = releases.filter((r) => !TERMINAL.includes(r.state));
  const waiting = active.find((r) => WAITING.includes(r.state));
  const busy = active.length > 0 ? "A release of this product is in progress" : undefined;
  const behind = health.data?.majorsBehind ?? null;
  const tested = health.data?.readmeFacts.tested ?? info?.tested ?? undefined;
  const current = health.data?.currentWordpress ?? stats.data?.data.currentWordpress ?? undefined;
  const branch = (v?: string | null) => v?.split(".").slice(0, 2).join(".");
  // The live tag on the server, so a release made on another computer shows its own date and revision.
  const liveTag = tags.data?.tags.find((t) => t.version === product.currentVersion);
  const last = liveTag?.date ? { date: liveTag.date, revision: liveTag.revision } : product.lastSuccessfulRelease ? { date: swiftDate(product.lastSuccessfulRelease.date), revision: product.lastSuccessfulRelease.revision } : undefined;
  const released = !!product.currentVersion;

  // Needs attention: each problem with one action, most urgent first.
  const items: Attention[] = [];
  if (waiting) items.push({ tone: "orange", icon: "release", title: `Release ${waiting.version ?? ""} is waiting for your approval`, text: "Nothing is published until you approve it.", action: { label: "Continue…", run: () => onOpenRelease(waiting.id) } });
  else if (active[0]) items.push({ tone: "orange", icon: "release", title: `Release ${active[0].version ?? ""} is in progress`, text: "Open it to see where it is.", action: { label: "Open…", run: () => onOpenRelease(active[0].id) } });
  if (status.workingCopyExists === false) items.push({ tone: "blue", icon: "update", title: "Check out the working copy", text: "ReleaseDock needs a local copy of trunk and the tag list before it can release.", action: { label: "Check Out", run: () => onAction("checkOut"), disabled: busy } });
  for (const r of health.data?.release ?? []) {
    if (r.status === "failed" && !r.message.startsWith("Tested up to")) items.push({ tone: "red", icon: "warn", title: r.message, text: "WordPress.org reads the Stable tag from trunk/readme.txt.", action: { label: "Open Releases", run: () => onAction("releases") } });
  }
  if (tested && current && behind != null && behind >= 2) {
    items.push({
      tone: behind >= 3 ? "red" : "orange", icon: "warn",
      title: `Tested up to ${tested} is ${behind} major versions behind WordPress ${branch(current)}`,
      text: behind >= 3 ? "WordPress.org shows “This plugin hasn’t been tested with the latest 3 major releases of WordPress”. A readme-only update fixes it." : "At 3 behind, WordPress.org warns visitors. A readme-only update fixes it.",
      action: product.type === "plugin" && released ? { label: "Update Readme…", run: () => onAction("readmeUpdate"), disabled: busy } : undefined,
    });
  }
  if (server?.behind && status.workingCopyExists !== false) items.push({ tone: "blue", icon: "down", title: "WordPress.org has commits you don't have", text: "Update before you release so you don't publish over them.", action: { label: "Update", run: () => onAction("update"), disabled: busy ?? (offline ? "Can't reach the SVN server" : undefined) } });
  if (status.localChanges > 0) items.push({ tone: "orange", icon: "doc", title: `${status.localChanges} local change${status.localChanges === 1 ? "" : "s"} in the working copy`, text: "Changed here and not on WordPress.org.", action: { label: "Review Changes", run: () => onAction("files") } });
  if (status.unread > 0) items.push({ tone: "blue", icon: "bell", title: `${status.unread} new commit${status.unread === 1 ? "" : "s"} made outside ReleaseDock`, text: "Look at them before your next release.", action: { label: "Open Activity", run: () => onAction("activity") } });
  const open = info?.supportThreads != null ? info.supportThreads - (info.supportThreadsResolved ?? 0) : 0;
  if (open > 0 && links) items.push({ tone: "purple", icon: "chat", title: `${open} unresolved support thread${open === 1 ? "" : "s"}`, text: `${info?.supportThreadsResolved ?? 0} of ${info?.supportThreads} resolved in the last two months.`, action: { label: "Open Support ↗", web: true, run: () => openUrl(links.unresolved) } });

  // Downloads: last 30 days against the 30 before.
  const days = stats.data?.data.downloads ?? [];
  const sum = (a: { count: number }[]) => a.reduce((n, d) => n + d.count, 0);
  const last30 = sum(days.slice(-30)), prev30 = sum(days.slice(-60, -30));
  const trend = prev30 > 0 ? Math.round(((last30 - prev30) / prev30) * 100) : undefined;
  const ratings = info?.ratings ?? [0, 0, 0, 0, 0];
  const totalRatings = ratings.reduce((a, b) => a + b, 0);

  return (
    <div className="pv3"><div className="pad overview">
      <div className="card hero-card">
        {banner && <div className="hero-banner" style={{ backgroundImage: `url(${banner})` }} />}
        <div className="hero">
          <div style={{ marginTop: banner ? -40 : 0, position: "relative", zIndex: 1, flex: "none" }}><ProductIcon id={product.id} type={product.type} size={64} /></div>
          <div style={{ minWidth: 0 }}>
            <h2 className="selectable">{product.name}</h2>
            <div className="meta">
              <span>{product.type === "plugin" ? "Plugin" : "Theme"} · {product.slug}</span>
              {released ? <span className="tag green">● Live {product.currentVersion}</span> : <span className="tag gray">Not released yet</span>}
              {health.data?.readmeFacts.stableTag && <span>Stable tag {health.data.readmeFacts.stableTag}</span>}
              {waiting && <span className="tag orange">{waiting.version} waiting for approval</span>}
            </div>
          </div>
          <div className="big-ver">
            <div className="v">{product.currentVersion ?? "—"}</div>
            <div className="l">{last ? <>Released <Ago at={last.date} />{last.revision ? ` · r${last.revision}` : ""}</> : "Nothing released"}</div>
          </div>
        </div>
        <div className="fresh">
          {checking && !server
            ? <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span className="spinner" /> Checking WordPress.org…</span>
            : server?.problem
            ? <span className="selectable"><span className="dot red" /><b>{server.problemKind === "network" ? "Can't reach the SVN server" : "Can't check WordPress.org"}</b> · {server.problem.split("\n")[0]}</span>
            : status.workingCopyExists === false
              ? <span><span className="dot orange" />Working copy <b>not checked out yet</b></span>
              : <>
                <span><span className="dot" />Working copy <b>{server?.localRevision ? `r${server.localRevision}` : "…"}</b></span>
                <span>{checking ? <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span className="spinner" /> Checking WordPress.org…</span>
                  : server?.behind ? <><span className="dot blue" /><b>Commits on the server</b> you don't have</> : <><span className="dot" />Up to date with WordPress.org</>}</span>
                <span>{status.localChanges ? <><span className="dot orange" /><b>{status.localChanges} local change{status.localChanges === 1 ? "" : "s"}</b></> : "No local changes"}</span>
              </>}
          <span className="acts">{server && <span>Checked <Ago at={server.checkedAt} /></span>}
            <button className="btn sm" disabled={checking} onClick={() => { onCheckServer(); stats.reload(); screenApi.directoryStats(product.id, true).then(() => stats.reload(), () => {}); }}>Check Now</button></span>
        </div>
      </div>

      <div className="h-sec">Needs attention {items.length > 0 && <span className="tag gray">{items.length}</span>}</div>
      <div className="card attn" style={{ padding: "4px 0" }}>
        {items.length === 0
          ? <div className="attn-row"><div className="sym green"><Ic name="check" className="" /></div><div><div className="t">All clear</div><div className="s">Up to date with WordPress.org, no local changes and nothing waiting.</div></div></div>
          : items.map((a) => (
            <div className="attn-row" key={a.title}>
              <div className={`sym ${a.tone}`}><Ic name={a.icon} className="" /></div>
              <div style={{ minWidth: 0 }}><div className="t">{a.title}</div><div className="s">{a.text}</div></div>
              {a.action && <button className={`btn sm ${a.action.web ? "web" : ""}`} disabled={!!a.action.disabled} title={a.action.disabled} onClick={a.action.run}>{a.action.label}</button>}
            </div>
          ))}
      </div>

      {links && (
        <>
          <div className="h-sec">On WordPress.org {stats.data && <span className="faint" style={{ fontWeight: 400, fontSize: 12 }}>{stats.data.problem ? "as of " : "checked "}<Ago at={stats.data.fetchedAt} /></span>}
            <span className="more"><button className="link web" onClick={() => openUrl(links.advanced)}>Advanced View ↗</button></span></div>
          {stats.loading && !stats.data ? (
            <div className="wstats">{[0, 1, 2, 3, 4].map((i) => <div className="card stat" key={i}><Skel w="50%" h={10} /><Skel w="70%" h={20} mt={8} /><Skel w="90%" h={22} mt={8} /></div>)}</div>
          ) : stats.error && !stats.data ? (
            <div className="card"><p className="muted selectable">WordPress.org couldn't be asked: {stats.error}</p><button className="btn sm" style={{ marginTop: 8 }} onClick={stats.reload}>Try Again</button></div>
          ) : !info ? (
            <div className="card"><p className="muted">WordPress.org doesn't list {product.slug} (yet). It appears here once the directory has it.</p></div>
          ) : (
            <div className="wstats">
              <Stat k="Active installs" v={info.activeInstalls == null ? "—" : info.activeInstalls < 10 ? "Fewer than 10" : `${count(info.activeInstalls)}+`} d="WordPress.org rounds this number" />
              <Stat k="Downloads · 30 days" v={count(last30)} d={<>{trend != null && <span className={trend >= 0 ? "up" : "down"}>{trend >= 0 ? "▲" : "▼"} {Math.abs(trend)}%</span>}{trend != null && " vs the 30 before · "}{count(stats.data?.data.summary?.allTime ?? info.downloaded)} all time</>}>
                <Spark values={days.slice(-30).map((d) => d.count)} />
              </Stat>
              <Stat k="Rating" v={<>{info.rating != null ? (info.rating / 20).toFixed(1) : "—"} <span className="stars">{"★".repeat(Math.round((info.rating ?? 0) / 20))}</span></>}>
                {[5, 4, 3, 2, 1].map((n) => {
                  const pct = totalRatings ? Math.round((ratings[n - 1] / totalRatings) * 100) : 0;
                  return <div className="rbar" key={n}><span>{n}</span><i style={{ ["--w" as string]: `${pct}%` }} /><span>{pct}%</span></div>;
                })}
                <div className="d">{count(info.numRatings)} ratings</div>
              </Stat>
              {info.supportThreads != null
                ? <Stat k="Support · 2 months" v={<>{info.supportThreadsResolved ?? 0}<span className="muted" style={{ fontSize: 14, fontWeight: 500 }}> / {info.supportThreads}</span></>} d={<>resolved{open > 0 && <> · <span style={{ color: "var(--orange)" }}>{open} open</span></>}</>} />
                : <Stat k="Last updated" v={info.lastUpdated?.split(" ")[0] ?? "—"} />}
              <div className="card stat"><div className="k">Compatibility</div><div className="compat">
                <div><span className="muted">Tested up to</span><span style={{ color: behind != null && behind >= 3 ? "var(--red)" : behind != null && behind >= 2 ? "var(--orange)" : undefined, fontWeight: 600 }}>{tested ?? "—"}{behind != null && behind >= 2 ? " ⚠" : ""}</span></div>
                <div><span className="muted">Current WordPress</span><b>{branch(current) ?? "—"}</b></div>
                <div><span className="muted">Requires</span><span>WP {info.requires ?? "—"} · PHP {info.requiresPhp ?? "—"}</span></div>
              </div></div>
            </div>
          )}
        </>
      )}

      <div className="ov-grid">
        <div>
          <div className="h-sec">Recent activity <span className="more"><button className="link" onClick={() => onAction("activity")}>Open Activity</button></span></div>
          <div className="card">
            {recent.loading && !recent.data ? [0, 1, 2].map((i) => <div key={i} style={{ marginBottom: 12 }}><Skel w="60%" h={13} /><Skel w="35%" h={11} mt={6} /></div>)
              : recent.error ? <p className="muted selectable">{recent.error}</p>
              : !recent.data?.length ? <Blank icon="release" title="No commits yet" text="Commits to this product appear here, newest first." />
              : recent.data.map((c) => (
                <div className="mini-commit" key={c.revision}>
                  <span className="r">r{c.revision}{unread.has(c.revision) && <span className="unread-dot" />}</span>
                  <div className="m"><div>{c.message || "No message"}</div>
                    <div className="w">{c.author ?? "unknown"}{c.date ? <> · <Ago at={c.date} /></> : ""}{c.tag && <> · <span className="tag green">tags/{c.tag}</span></>}</div></div>
                </div>
              ))}
          </div>
          {released && (
            <>
              <div className="h-sec">Releases <span className="more"><button className="link" onClick={() => onAction("releases")}>All {tags.data?.tags.length ?? ""} versions</button></span></div>
              <div className="card">
                {tags.loading && !tags.data ? <Skel w="80%" /> : tags.error ? <p className="muted selectable">{tags.error}</p> : (
                  <>
                    {(tags.data?.tags ?? []).slice(0, 4).map((t) => (
                      <div className="mini-rel" key={t.version}>
                        <span className="v">{t.version}</span>
                        {t.version === tags.data?.stableTag ? <span className="tag green">Live</span> : <span className="tag gray">Earlier</span>}
                        <span className="muted">{t.date ? <Ago at={t.date} /> : ""}</span>
                        <BranchShare version={t.version} shares={stats.data?.data.versionShare ?? []} newestOfBranch={(tags.data?.tags ?? []).find((x) => branch(x.version) === branch(t.version))?.version === t.version} />
                      </div>
                    ))}
                    {(stats.data?.data.versionShare.length ?? 0) > 0 && <div className="faint" style={{ fontSize: 11, marginTop: 6 }}>Share of active installs per major.minor version, from WordPress.org</div>}
                  </>
                )}
              </div>
            </>
          )}
        </div>
        <div>
          <RepositoryCard product={product} onEdit={() => onAction("edit")} onBump={onBump} busy={busy} />
          <div className="h-sec">Release setup</div>
          <div className="card">
            <dl className="kv">
              <dt>Mode</dt><dd>{modeName[product.releaseMode] ?? product.releaseMode}{product.releaseMode === "automatic" ? (product.automationEnabled ? " · allowed" : " · not allowed yet") : ""}</dd>
              <dt>Build command</dt><dd>{product.buildCommand?.trim() ? <span className="mono selectable">{product.buildCommand.trim()}</span> : <span className="faint">None — folders are released as they are</span>}</dd>
              {product.type === "plugin" && <><dt>Assets folder</dt><dd>{product.assetsPath ? <span className="mono selectable ell">{tilde(product.assetsPath)}</span> : <span className="faint">Not synced</span>}</dd></>}
              <dt>GitHub</dt><dd>{product.githubRepositoryURL
                ? <><button className="link web" onClick={() => openUrl(product.githubRepositoryURL!)}>{githubPath(product.githubRepositoryURL)} ↗</button>
                  {product.githubRelease?.enabled && <span className="tag green" style={{ marginLeft: "auto" }}>Releases {product.githubRelease.tagPrefix}&lt;version&gt;</span>}</>
                : <span className="faint">Not connected</span>}</dd>
            </dl>
            <div className="danger-zone">
              <button className="btn sm" disabled={!!busy || !released} title={busy ?? (!released ? "Nothing has been released yet" : undefined)} onClick={() => onAction("restore")}>Restore Older Version…</button>
              <button className="btn sm danger" style={{ marginLeft: "auto" }} disabled={!!busy} title={busy} onClick={() => onAction("remove")}>Remove from ReleaseDock…</button>
            </div>
            <div className="faint" style={{ fontSize: 11.5, marginTop: 6 }}>Restore ships an older version's code again as a new version.</div>
          </div>
        </div>
      </div>
    </div></div>
  );
}

function Stat({ k, v, d, children }: { k: string; v: ReactNode; d?: ReactNode; children?: ReactNode }) {
  return <div className="card stat"><div className="k">{k}</div><div className="v">{v}</div>{d && <div className="d">{d}</div>}{children}</div>;
}

/** The install share of a version's major.minor branch, shown on the newest tag of that branch. */
function BranchShare({ version, shares, newestOfBranch }: { version: string; shares: { version: string; percent: number }[]; newestOfBranch: boolean }) {
  const branch = version.split(".").slice(0, 2).join(".");
  const share = shares.find((s) => s.version === branch);
  if (!share || !newestOfBranch) return <span className="pc" />;
  return <><span className="share"><i style={{ width: `${Math.min(100, share.percent)}%` }} /></span><span className="pc" title={`${branch}.x: ${share.percent}% of active installs`}>{Math.round(share.percent)}%</span></>;
}

/** Repository details with credentials (moved from the old product page; behaviour unchanged). */
function RepositoryCard({ product, onEdit, onBump, busy }: { product: Product; onEdit: () => void; onBump?: (folder: string) => void; busy?: string }) {
  const [stored, setStored] = useState<boolean>();
  const refreshStored = () => productsApi.hasStoredPassword(product.id).then(setStored, () => setStored(undefined));
  useEffect(() => { refreshStored(); }, [product]);
  // Contents (design-preview/older-tags-option.html): what svn actually holds, not just the setting.
  const [allTags, setAllTags] = useState<boolean | null>(null);
  useEffect(() => { productTabs.olderTagsDownloaded(product.id).then(setAllTags, () => setAllTags(null)); }, [product]);
  const plugin = product.type === "plugin";
  const [removing, setRemoving] = useState<{ sharing: string[]; error?: string }>();
  const askRemove = () => productsApi.sharingPassword(product.id).then((sharing) => setRemoving({ sharing }), () => setRemoving({ sharing: [] }));
  const remove = () => productsApi.removeStoredPassword(product.id).then(
    () => { setRemoving(undefined); refreshStored(); },
    (e) => setRemoving((r) => ({ sharing: r?.sharing ?? [], error: String(e) })));
  return (
    <>
      <div className="h-sec">Repository <span className="more"><button className="btn sm" onClick={onEdit}>Edit…</button></span></div>
      <div className="card">
        <dl className="kv">
          <dt>SVN URL</dt>
          <dd><span className="mono selectable ell">{product.svnRepositoryURL}</span>
            <button className="btn sm" style={{ marginLeft: "auto", flex: "none" }} onClick={() => navigator.clipboard.writeText(product.svnRepositoryURL)}>Copy</button></dd>
          <dt>Working copy</dt>
          <dd><span className="mono selectable ell">{tilde(product.workingCopyPath)}</span>
            <button className="btn sm" style={{ marginLeft: "auto", flex: "none" }} onClick={() => api.openFolder(product.workingCopyPath).catch(() => {})}>{SHOW_IN}</button></dd>
          {allTags !== null && <>
            <dt>Contents</dt>
            <dd>{allTags
              ? <span>{plugin ? "Trunk, assets and every tag" : "Every version"}</span>
              : <span>{plugin ? "Trunk and assets in full" : "Released version in full"}<span className="muted">{plugin ? " · older tags not downloaded" : " · older versions not downloaded"}</span></span>}
              <button className="btn sm" style={{ marginLeft: "auto", flex: "none" }} onClick={onEdit}>Change…</button></dd>
          </>}
          <dt>Development folder</dt>
          <dd>{product.localDevelopmentPath
            ? <><span className="mono selectable ell">{tilde(product.localDevelopmentPath)}</span>
              {onBump && <button className="btn sm" style={{ marginLeft: "auto", flex: "none" }} disabled={!!busy} title={busy} onClick={() => onBump(product.localDevelopmentPath!)}>Bump Version…</button>}</>
            : <span className="faint">Not set</span>}</dd>
          <dt>Credentials</dt>
          <dd style={{ flexWrap: "wrap", rowGap: 6 }}>{product.svnUsername ?? "No username"}{stored === true
            ? <span style={{ color: "var(--green)", marginLeft: 6, whiteSpace: "nowrap" }}>⚿ Saved in {IS_MAC ? "Keychain" : "credential store"}</span>
            : stored === false ? <span className="muted" style={{ marginLeft: 6, whiteSpace: "nowrap" }}>· password not stored</span> : null}
            <span style={{ marginLeft: "auto", display: "flex", gap: 6, flex: "none", flexWrap: "wrap", justifyContent: "flex-end" }}>
              <button className="btn sm" title="Change the WordPress.org username or SVN password" onClick={onEdit}>Change…</button>
              {stored === true && <button className="btn sm danger" onClick={askRemove}>Remove Saved Password…</button>}
            </span></dd>
        </dl>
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
    </>
  );
}

/** “A”, “A and B”, “A, B and C”. */
function listNames(names: string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
