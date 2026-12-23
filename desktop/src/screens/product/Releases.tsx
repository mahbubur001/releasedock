// The product's Releases tab (design-preview/product-screen-v3.html): the live release as a card with its path to
// sites, downloads with releases marked, install share, release checks, every version, and Compare.
import { useMemo, useState } from "react";
import { Linkify } from "../../components/Linkify";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Product, productTabs, ReleaseRow, releases as releasesApi, screenApi, swiftDate, TagRow, ValidationResult } from "../../api";
import { downloadVersion, Notice } from "../ProductActions";
import { Ago, Blank, count, directoryLinks, Ic, Skel, useAsync } from "./shared";
import { useColumnWidths } from "../../components/Resize";

const TERMINAL = ["completed", "failed", "cancelled"];
const bytes = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const COLORS = ["var(--blue)", "var(--teal)", "var(--indigo)", "var(--purple)", "var(--gray)"];
const DAY = 24 * 3600 * 1000;

interface Props {
  product: Product;
  releases: ReleaseRow[];
  onRestore: () => void;
  onReadmeUpdate: () => void;
  onOpenRelease: (releaseId: string) => void;
  notify: (notice: Notice | undefined) => void;
}

export function ReleasesTabV3({ product, releases, onRestore, onReadmeUpdate, onOpenRelease, notify }: Props) {
  const tags = useAsync(() => productTabs.releasedVersions(product.id), product.id);
  const stats = useAsync(() => screenApi.directoryStats(product.id), product.id);
  const health = useAsync(() => screenApi.health(product.id), `${product.id}:${stats.data?.fetchedAt ?? ""}`);
  const links = directoryLinks(product.svnRepositoryURL);
  const feed = useAsync(() => (links ? screenApi.directoryFeed(product.id) : Promise.resolve(undefined)), product.id);
  const [compare, setCompare] = useState<{ from: string; to: string }>();
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<string>();
  const cols = useColumnWidths("releases", 8);

  const list = tags.data?.tags ?? [];
  const stable = tags.data?.stableTag ?? undefined;
  const live = list.find((t) => t.version === stable) ?? list[0];
  const previous = live ? list[list.indexOf(live) + 1] : undefined;
  const record = releases.find((r) => r.version === live?.version && r.state === "completed" && r.mode !== "dryRun");
  const details = useAsync(() => (record ? releasesApi.get(record.id) : Promise.resolve(null)), record?.id ?? "none");
  const waiting = releases.find((r) => !TERMINAL.includes(r.state));
  const busy = waiting ? "A release of this product is in progress" : undefined;
  const shares = stats.data?.data.versionShare ?? [];
  const branch = (v: string) => v.split(".").slice(0, 2).join(".");
  const newestOfBranch = (t: TagRow) => list.find((x) => branch(x.version) === branch(t.version))?.version === t.version;
  const shareOf = (t: TagRow) => (newestOfBranch(t) ? shares.find((s) => s.version === branch(t.version))?.percent : undefined);
  const days = stats.data?.data.downloads ?? [];
  // Tag sizes: each is read once and kept (released tags never change).
  const sizes = useAsync(() => (list.length ? productTabs.tagSizes(product.id, list.map((t) => t.version)) : Promise.resolve({} as Record<string, number>)), `${product.id}:${list.map((t) => t.version).join(",")}`);
  const stableAt = list.findIndex((t) => t.version === stable);
  /** Where a version stands: live, newer than the Stable tag, replaced, or a ReleaseDock release that didn't finish. */
  const stateOf = (t: TagRow): { text: string; tone: string; title: string } => {
    const rec = releases.find((r) => r.version === t.version && r.mode !== "dryRun");
    if (rec?.state === "failed") return { text: "Release failed", tone: "red", title: "ReleaseDock's release of this version failed. See History." };
    if (rec?.state === "recoveryRequired") return { text: "Needs recovery", tone: "red", title: "ReleaseDock's release of this version needs recovery. See History." };
    if (rec && !TERMINAL.includes(rec.state)) return { text: "In progress", tone: "orange", title: "A ReleaseDock release of this version is under way." };
    if (t.version === stable) return { text: "Live", tone: "green", title: "The Stable tag: what WordPress.org serves to sites." };
    if (stableAt >= 0 && list.indexOf(t) < stableAt) return { text: "Not live", tone: "orange", title: `Newer than the Stable tag ${stable}: sites don't get it.` };
    return { text: "Replaced", tone: "", title: "An older release; sites on it are offered the live version." };
  };
  const sizeCell = (t: TagRow) => {
    const size = sizes.data?.[t.version];
    if (size == null) return <span className="faint">{sizes.loading ? "…" : "—"}</span>;
    const older = list[list.indexOf(t) + 1];
    const before = older ? sizes.data?.[older.version] : undefined;
    const growth = before ? Math.round(((size - before) / before) * 100) : 0;
    return <span className="num">{bytes(size)}{growth >= 25 && <span className="grow" title={`${growth}% bigger than ${older!.version}`}> ↑{growth}%</span>}</span>;
  };

  if (tags.error && !tags.data) return <div className="pv3"><div className="pad"><div className="card problem"><b>Couldn't list the versions.</b><p className="selectable">{tags.error}</p><button className="btn sm" style={{ marginTop: 8 }} onClick={tags.reload}>Try Again</button></div></div></div>;
  if (!tags.data) return <div className="pv3"><div className="pad"><div className="rel-top"><div className="card"><Skel w="30%" h={22} /><Skel w="60%" mt={10} /><Skel w="100%" h={60} mt={14} /></div><div className="card"><Skel w="100%" h={150} /></div></div></div></div>;
  if (!list.length || !live) return <div className="pv3"><Blank icon="release" title="No releases yet" text="Each version you publish becomes a tag in tags/ on WordPress.org and appears here with its downloads and install share." /></div>;

  const since = live.date ?? 0;
  const downloadsSince = days.filter((d) => Date.parse(d.date) >= since - DAY).reduce((n, d) => n + d.count, 0);
  const threadsSince = (feed.data?.data ?? []).filter((e) => e.kind === "support" && (e.date ?? 0) * 1000 >= since).length;
  const changelog = health.data?.readmeFacts.changelog ?? [];
  const directory = details.data?.directoryStatus;
  const github = details.data?.githubRelease;
  const shown = list.filter((t) => !filter || t.version.includes(filter.trim()));

  return (
    <div className="pv3"><div className="pad">
      {waiting && (
        <div className="banner orange" style={{ marginBottom: 14 }}><Ic name="release" /><span><b>{waiting.version ?? "A release"} is {waiting.state === "previewed" || waiting.state === "approved" ? "waiting for your approval" : "in progress"}.</b> Nothing is published until you approve it.</span>
          <button className="btn sm blue" style={{ marginLeft: "auto" }} onClick={() => onOpenRelease(waiting.id)}>Continue…</button></div>
      )}
      <div className="rel-top">
        <div className="card latest">
          <div className="vrow"><h3>{live.version}</h3>{live.version === stable ? <span className="tag green">● Live · Stable tag</span> : <span className="tag orange">Newest tag (Stable tag is {stable ?? "not set"})</span>}
            {live.byReleaseDock && <span className="tag blue">ReleaseDock</span>}<span className="spacer" />
            {previous && <button className="btn sm" onClick={() => setCompare({ from: previous.version, to: live.version })}>Compare with {previous.version}</button>}</div>
          <div className="sub">Released {live.date ? <Ago at={live.date} /> : ""}{live.author ? ` by ${live.author}` : ""}{live.revision ? ` · r${live.revision}` : ""}</div>
          <div className="pipeline">
            <div className={`p ${record?.committedRevision || live.revision ? "done" : ""}`}><b><Ic name="check" />Committed</b><span>{record?.committedRevision ? `r${record.committedRevision} verified` : live.revision ? `r${live.revision}` : "—"}</span></div>
            <div className={`p ${directory?.state === "live" || directory?.state === "superseded" ? "done" : directory?.state === "pending" ? "wait" : ""}`}><b><Ic name="shield" />WordPress.org</b>
              <span>{directory?.state === "live" ? <>Served to sites{directory.liveSince ? <> · <Ago at={swiftDate(directory.liveSince)} /></> : ""}</> : directory?.state === "pending" ? "In security review (up to 6 h)" : directory?.state === "superseded" ? "Served, then replaced" : record ? "Not checked yet" : "Released before ReleaseDock"}</span></div>
            <div className={`p ${github?.tag && !github.error ? "done" : github?.error ? "wait" : ""}`}><b><Ic name="release" />GitHub release</b>
              <span>{github?.error ? "Failed — see History" : github?.tag ? github.tag : product.githubRelease?.enabled ? "Not published" : "Off for this product"}</span></div>
          </div>
          {changelog.length > 0 && <div className="notes-md"><h5>What's new in {live.version}</h5><ul>{changelog.map((line, i) => <li key={i}><Linkify text={line} github={product.githubRepositoryURL} /></li>)}</ul></div>}
          <div className="mini-stats">
            <div><b>{shareOf(live) != null ? `${Math.round(shareOf(live)!)}%` : "—"}</b>of active installs{shareOf(live) != null ? ` (${branch(live.version)}.x)` : ""}</div>
            <div><b>{days.length ? count(downloadsSince) : "—"}</b>downloads since release</div>
            <div><b>{feed.data ? threadsSince : "—"}</b>support threads since release</div>
          </div>
          <div className="d-acts" style={{ marginTop: 12 }}>
            <button className="btn sm" onClick={() => downloadVersion(product, live.version, notify)}>Download ZIP</button>
            {links && <button className="btn sm web" onClick={() => openUrl(`${links.trac}/browser/${links.slug}/tags/${live.version}`)}>Open in Trac ↗</button>}
            {links && <button className="btn sm web" onClick={() => openUrl(links.page)}>View on WordPress.org ↗</button>}
            <button className="btn sm" disabled={!!busy} title={busy} onClick={onRestore}>Restore an Older Version…</button>
          </div>
        </div>
        <div>
          <div className="card">
            <div className="row-flex" style={{ marginBottom: 6 }}><b>Downloads per day</b><span className="muted" style={{ marginLeft: "auto", fontSize: 11.5 }}>last 90 days · releases marked</span></div>
            {days.length ? <DownloadsChart days={days} tags={list} /> : stats.loading ? <Skel w="100%" h={150} /> : <p className="muted">WordPress.org has no download numbers for this product.</p>}
          </div>
          {shares.length > 0 && (
            <div className="card" style={{ marginTop: 12 }}><b>Active versions</b>
              <div className="adopt">{shares.map((s, i) => <i key={s.version} style={{ width: `${s.percent}%`, background: COLORS[Math.min(i, COLORS.length - 1)] }} title={`${s.version}: ${s.percent}% of active installs`} />)}</div>
              <div className="legend">{shares.map((s, i) => <span key={s.version} style={{ ["--c" as string]: COLORS[Math.min(i, COLORS.length - 1)] }}>{s.version === "other" ? "Older" : `${s.version}.x`} {Math.round(s.percent)}%</span>)}</div>
            </div>
          )}
          <div className="card checks" style={{ marginTop: 12 }}><b>Release checks</b>
            {health.loading && !health.data ? <Skel w="80%" mt={8} /> : <Checks results={health.data?.release ?? []} onReadmeUpdate={product.type === "plugin" ? onReadmeUpdate : undefined} busy={busy} />}
          </div>
        </div>
      </div>

      <div className="h-sec">All versions <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}>{list.length} tag{list.length === 1 ? "" : "s"} · newest first</span>
        <span className="more"><label className="search" style={{ width: 200 }}><Ic name="search" className="" /><input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter versions" /></label></span></div>
      <div className="card" style={{ padding: 0, overflow: "auto" }}>
        <table ref={cols.ref} className={`table${cols.sized ? " sized" : ""}`} style={cols.tableStyle}>
          <thead><tr>{["Version", "State", "Released", "Revision", "Size", "By", "Active installs"].map((h, i) => <th key={h} style={cols.width(i)}>{h}{cols.grip(i)}</th>)}<th /></tr></thead>
          <tbody>
            {shown.map((t, i) => {
              const share = shareOf(t);
              const older = list[list.indexOf(t) + 1];
              return (
                <tr key={t.version} className={`pick ${selected === t.version ? "sel" : ""}`} onClick={() => setSelected(t.version)}>
                  <td><b>{t.version}</b></td>
                  <td>{(() => { const st = stateOf(t); return <span className={`tag ${st.tone}`} title={st.title}>{st.text}</span>; })()}</td>
                  <td>{t.date ? <Ago at={t.date} /> : ""}</td>
                  <td className="num">{t.revision ? `r${t.revision}` : ""}</td>
                  <td>{sizeCell(t)}</td>
                  <td>{t.author ?? ""} {t.byReleaseDock && <span className="tag blue">ReleaseDock</span>}</td>
                  <td>{share != null ? <span className="share-cell" title={`${branch(t.version)}.x`}><i><b style={{ width: `${Math.min(100, share)}%` }} /></i><span className="num">{Math.round(share)}%</span></span> : <span className="faint">{i === 0 || newestOfBranch(t) ? "—" : ""}</span>}</td>
                  <td><div className="row-acts">
                    <button className="link" onClick={(e) => { e.stopPropagation(); setCompare({ from: older?.version ?? t.version, to: older ? t.version : "trunk" }); }}>Compare…</button>
                    <button className="link" onClick={(e) => { e.stopPropagation(); downloadVersion(product, t.version, notify); }}>Download ZIP</button>
                    {links && <button className="link web" onClick={(e) => { e.stopPropagation(); openUrl(`${links.trac}/browser/${links.slug}/tags/${t.version}`); }}>Trac ↗</button>}
                    {t.version !== stable && <button className="link" disabled={!!busy} title={busy} onClick={(e) => { e.stopPropagation(); onRestore(); }}>Restore…</button>}
                  </div></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="faint" style={{ fontSize: 11.5, margin: "8px 4px" }}>Sorted with PHP version_compare. Install share is by major.minor version, as WordPress.org reports it.</p>
      {compare && <CompareSheet product={product} versions={list.map((t) => t.version)} from={compare.from} to={compare.to} trac={links ? `${links.trac}/changeset?old_path=${links.slug}/tags/` : undefined} onClose={() => setCompare(undefined)} />}
    </div></div>
  );
}

function Checks({ results, onReadmeUpdate, busy }: { results: ValidationResult[]; onReadmeUpdate?: () => void; busy?: string }) {
  if (!results.length) return <div className="ck" style={{ marginTop: 6 }}><Ic name="info" className="i info-i" />Nothing to check yet.</div>;
  return (
    <>
      {results.map((r, i) => (
        <div className="ck" key={i} style={i === 0 ? { marginTop: 6 } : undefined}>
          <Ic name={r.status === "passed" ? "check" : "warn"} className={`i ${r.status === "passed" ? "ok-i" : r.status === "failed" ? "bad-i" : "warn-i"}`} />
          <span>{r.message}</span>
          {r.message.startsWith("Tested up to") && r.status !== "passed" && onReadmeUpdate && <span className="r2"><button className="link" disabled={!!busy} title={busy} onClick={onReadmeUpdate}>Update Readme…</button></span>}
        </div>
      ))}
    </>
  );
}

function DownloadsChart({ days, tags }: { days: { date: string; count: number }[]; tags: TagRow[] }) {
  const w = 600, h = 150, pad = 18;
  const max = Math.max(1, ...days.map((d) => d.count));
  const bw = (w - pad) / days.length;
  const first = Date.parse(days[0].date);
  const marks = tags.filter((t) => t.date && t.date >= first).map((t) => ({ v: t.version, x: pad + ((t.date! - first) / DAY) * bw + bw / 2 }));
  return (
    <svg className="chart" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label="Downloads per day for the last 90 days">
      {days.map((d, i) => {
        const bh = (d.count / max) * (h - 34);
        return <rect key={d.date} className="bar" x={pad + i * bw} y={h - 16 - bh} width={Math.max(bw - 1.5, 1)} height={bh} rx={1}><title>{`${d.date}: ${d.count.toLocaleString()} downloads`}</title></rect>;
      })}
      {marks.map((m, i) => {
        // Releases close together get their labels on alternating rows so they don't overlap.
        const crowded = i > 0 && Math.abs(m.x - marks[i - 1].x) < 34;
        const y = crowded && i % 2 === 1 ? 22 : 10;
        return <g className="rel" key={m.v}><line x1={m.x} x2={m.x} y1={y + 2} y2={h - 16} /><text x={m.x + 3} y={y}>{m.v}</text></g>;
      })}
      <text className="axis" x={pad} y={h - 3}>{days[0].date}</text>
      <text className="axis" x={w - 60} y={h - 3}>{days[days.length - 1].date}</text>
    </svg>
  );
}

function CompareSheet({ product, versions, from: initialFrom, to: initialTo, onClose }: { product: Product; versions: string[]; from: string; to: string; trac?: string; onClose: () => void }) {
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);
  const files = useAsync(() => productTabs.compareVersions(product.id, from, to), `${product.id}:${from}:${to}`);
  const commits = useAsync(() => screenApi.commitsBetween(product.id, from, to), `${product.id}:${from}:${to}`);
  const options = useMemo(() => ["trunk", ...versions], [versions]);
  const letter: Record<string, string> = { modified: "M", added: "A", deleted: "D", replaced: "R" };
  return (
    <div className="scrim" onClick={onClose}>
      <div className="card sheet" style={{ width: 680, maxHeight: "80vh", overflow: "auto" }} onClick={(e) => e.stopPropagation()}>
        <h3>Compare versions</h3>
        <p className="muted">Read from WordPress.org. Your working copy doesn't change.</p>
        <div className="row-flex" style={{ marginTop: 12, gap: 8, display: "flex", alignItems: "center" }}>
          <select value={from} onChange={(e) => setFrom(e.target.value)}>{options.map((v) => <option key={v}>{v}</option>)}</select>
          <span className="muted">→</span>
          <select value={to} onChange={(e) => setTo(e.target.value)}>{options.map((v) => <option key={v}>{v}</option>)}</select>
          <span style={{ flex: 1 }} />
          <span className="muted" style={{ fontSize: 12 }}>{files.data ? `${files.data.length} file${files.data.length === 1 ? "" : "s"}` : ""}{commits.data ? ` · ${commits.data.length} commit${commits.data.length === 1 ? "" : "s"}` : ""}</span>
        </div>
        <div className="two-col">
          <div><div className="h-sec" style={{ marginTop: 0 }}>Files</div>
            {files.error ? <p className="selectable" style={{ color: "var(--red)" }}>{files.error}</p> : !files.data ? <Skel w="80%" /> : !files.data.length ? <p className="muted">No differences.</p> : (
              <div className="files-list">{files.data.slice(0, 300).map((c) => <div key={c.path} className="f"><span className={`st ${letter[c.status] ?? "M"}`}><i>{letter[c.status] ?? "M"}</i></span><span className="ell">{c.path}</span></div>)}</div>
            )}</div>
          <div><div className="h-sec" style={{ marginTop: 0 }}>Commits between them</div>
            {commits.error ? <p className="selectable" style={{ color: "var(--red)" }}>{commits.error}</p> : !commits.data ? <Skel w="80%" /> : !commits.data.length ? <p className="muted">No commits in between.</p> : (
              <div className="files-list">{commits.data.slice(0, 100).map((c) => <div key={c.revision} className="f" style={{ fontFamily: "inherit" }}><b>r{c.revision}</b><span className="ell">{c.message}</span></div>)}</div>
            )}</div>
        </div>
        <div className="actions"><button className="btn blue" onClick={onClose}>Done</button></div>
      </div>
    </div>
  );
}
