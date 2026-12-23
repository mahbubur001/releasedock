// The product's Activity tab (design-preview/product-screen-v3.html): commits grouped by day with search and filters,
// where the working copy and the live version are, WordPress.org reviews and support threads, and a detail pane.
import { useEffect, useMemo, useRef, useState } from "react";
import { Linkify } from "../../components/Linkify";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ActivityEntry, errorText, FeedItem, LogSearch, Product, productTabs, screenApi, ServerComparison } from "../../api";
import { DiffView, parseDiff, WhitespaceToggle, WrapToggle } from "./DiffView";
import { Ago, Blank, directoryLinks, Ic, Skel, useAsync } from "./shared";
import { PaneSplitter } from "../../components/Resize";
import { readOnLeave } from "./activityRead";

type Filter = "all" | "unreleased" | "server" | "mine" | "releases" | "wporg";
type Row = { kind: "commit"; c: ActivityEntry; at: number } | { kind: "event"; e: FeedItem; at: number };

const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "short", year: "numeric" });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const WEEK = 7 * 24 * 3600 * 1000;

export function ActivityTabV3({ product, server, onRead, onNewRelease }: {
  product: Product;
  server?: ServerComparison & { checkedAt: number };
  onRead?: () => void;
  onNewRelease: () => void;
}) {
  const [limit, setLimit] = useState(50);
  const log = useAsync(() => productTabs.activity(product.id, limit), `${product.id}:${limit}:${server?.checkedAt ?? ""}`);
  const tags = useAsync(() => productTabs.releasedVersions(product.id), product.id);
  const links = directoryLinks(product.svnRepositoryURL);
  const feed = useAsync(() => (links ? screenApi.directoryFeed(product.id) : Promise.resolve(undefined)), product.id);
  const [unread, setUnread] = useState<Set<number>>(new Set());
  useEffect(() => {
    const read = () => productTabs.activityStatus(product.id).then((s) => setUnread(new Set(s.unread)), () => {});
    read();
    // The product menu's Mark Activity as Read (App.tsx) says so, so the dots here go too.
    const onRead = (e: Event) => { if ((e as CustomEvent).detail === product.id) read(); };
    window.addEventListener("rd-activity-read", onRead);
    return () => window.removeEventListener("rd-activity-read", onRead);
  }, [product.id]);
  // Leaving the tab (another tab, another product, closing the window) marks the unread commits it showed as read.
  const leaving = useRef({ unread: [] as number[], shown: [] as number[], onRead });
  leaving.current = { unread: [...unread], shown: log.data?.map((c) => c.revision) ?? [], onRead };
  useEffect(() => {
    let done = false;
    const leave = () => {
      const { unread, shown, onRead } = leaving.current;
      const revision = readOnLeave(unread, shown);
      if (done || revision == null) return;
      done = true;
      productTabs.markActivityRead(product.id, revision).then(() => onRead?.(), () => {});
    };
    window.addEventListener("pagehide", leave);
    return () => { window.removeEventListener("pagehide", leave); leave(); };
  }, [product.id]);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string>();

  const entries = log.data ?? [];
  const stable = tags.data?.stableTag;
  const liveRevision = tags.data?.tags.find((t) => t.version === stable)?.revision ?? entries.find((c) => c.tag === stable)?.revision;
  const localRevision = server?.localRevision;
  const isUnreleased = (c: ActivityEntry) => liveRevision != null && c.revision > liveRevision && c.paths.some((p) => p.path.startsWith("trunk/"));
  const isOnServerOnly = (c: ActivityEntry) => localRevision != null && c.revision > localRevision;
  const events = feed.data?.data ?? [];

  const q = query.trim().toLowerCase();
  // A search looks through the whole history (kept locally, topped up with new commits), not just what's loaded.
  const [found, setFound] = useState<{ query: string; result?: LogSearch; error?: string }>();
  useEffect(() => {
    if (!q) { setFound(undefined); return; }
    setFound((f) => (f?.query === q ? f : { query: q }));
    const timer = window.setTimeout(() => {
      productTabs.searchActivity(product.id, q).then((result) => setFound({ query: q, result }), (e) => setFound({ query: q, error: errorText(e) }));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [q, product.id]);
  const searched = q && found?.query === q && found.result ? found.result : undefined;
  const source = searched ? searched.entries : entries;
  const matches = (c: ActivityEntry) => !q || c.message.toLowerCase().includes(q) || (c.author ?? "").toLowerCase().includes(q)
    || `r${c.revision}` === q || String(c.revision) === q.replace(/^r/, "") || c.paths.some((p) => p.path.toLowerCase().includes(q));
  const rows: Row[] = useMemo(() => {
    const commits: Row[] = source
      .filter((c) => {
        if (!searched && !matches(c)) return false;
        if (filter === "unreleased") return isUnreleased(c);
        if (filter === "server") return isOnServerOnly(c);
        if (filter === "mine") return !!product.svnUsername && c.author === product.svnUsername;
        if (filter === "releases") return !!c.tag;
        return filter === "all";
      })
      .map((c) => ({ kind: "commit", c, at: c.date ?? 0 }));
    const oldest = entries.length ? Math.min(...entries.map((c) => c.date ?? Infinity)) : 0;
    const shownEvents: Row[] = filter === "all" || filter === "wporg"
      ? events.filter((e) => e.date && e.date * 1000 >= oldest && (!q || e.title.toLowerCase().includes(q) || (e.author ?? "").toLowerCase().includes(q)))
        .map((e) => ({ kind: "event", e, at: (e.date ?? 0) * 1000 }))
      : [];
    return [...commits, ...shownEvents].sort((a, b) => b.at - a.at);
  }, [entries, source, searched, events, filter, q, liveRevision, localRevision]);

  const counts = {
    unreleased: entries.filter(isUnreleased).length,
    server: entries.filter(isOnServerOnly).length,
    releases: entries.filter((c) => c.tag).length,
    wporg: events.length,
  };
  const keyOf = (r: Row) => r.kind === "commit" ? `r${r.c.revision}` : r.e.link;
  const current = rows.find((r) => keyOf(r) === selected) ?? rows[0];

  // ↑/↓ (or j/k) move through the list.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT" || e.metaKey || e.ctrlKey || e.altKey) return;
      const dir = e.key === "ArrowDown" || e.key === "j" ? 1 : e.key === "ArrowUp" || e.key === "k" ? -1 : 0;
      if (!dir || !rows.length) return;
      e.preventDefault();
      const i = Math.max(0, rows.findIndex((r) => r === current));
      const next = rows[Math.min(rows.length - 1, Math.max(0, i + dir))];
      setSelected(keyOf(next));
      document.querySelector(`[data-key="${CSS.escape(keyOf(next))}"]`)?.scrollIntoView({ block: "nearest" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const markAllRead = () => {
    const newest = entries[0]?.revision;
    if (newest == null) return;
    productTabs.markActivityRead(product.id, newest).then(() => { setUnread(new Set()); onRead?.(); }, () => {});
  };

  if (log.error && !log.data) return <div className="pv3"><div className="pad"><div className="card problem"><b>Couldn't read the SVN log.</b><p className="selectable">{log.error}</p><button className="btn sm" style={{ marginTop: 8 }} onClick={log.reload}>Try Again</button></div></div></div>;
  if (!log.data) return <div className="pv3"><div className="pad">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} style={{ display: "flex", gap: 12, margin: "14px 0" }}><Skel w="70px" h={14} /><div style={{ flex: 1 }}><Skel w="60%" h={13} /><Skel w="35%" h={11} mt={7} /></div></div>)}</div></div>;
  if (entries.length === 0) return <div className="pv3"><Blank icon="release" title="No commits yet" text="Commits to this product on WordPress.org appear here, newest first. ReleaseDock reads only this product's folder, never the whole shared repository." /></div>;

  // Commits per week, last 12 weeks.
  const now = Date.now();
  const weeks = Array.from({ length: 12 }, (_, i) => entries.filter((c) => c.date && c.date > now - (12 - i) * WEEK && c.date <= now - (11 - i) * WEEK).length);
  const maxWeek = Math.max(1, ...weeks);

  // Group by day, with the working-copy and live markers where they fall (only when nothing is filtered).
  const showMarkers = filter === "all" && !q;
  let wcPlaced = false, livePlaced = false, newPlaced = false;
  const days: [string, Row[]][] = [];
  for (const r of rows) {
    const day = r.at ? dayFormat.format(r.at) : "Unknown date";
    if (!days.length || days[days.length - 1][0] !== day) days.push([day, []]);
    days[days.length - 1][1].push(r);
  }
  const unreleasedCount = counts.unreleased;
  const serverOnly = entries.filter((c) => isUnreleased(c) && isOnServerOnly(c)).length;

  return (
    <div className="pv3" style={{ height: "100%" }}><div className="split">
      <div className="list">
        <div className="feed-head">
          <div className="row-flex">
            <label className="search"><Ic name="search" className="" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search all history: words, &quot;a phrase&quot;, -exclude, r123" title='Every commit is searched. Use "quotes" for a phrase and -word to leave matches out.' /></label>
            {q && <span className="muted search-state">{searched ? `${searched.entries.length}${searched.truncated ? "+" : ""} of ${searched.searched} commits${searched.problem ? " (WordPress.org didn't answer; searched the kept history)" : ""}`
              : found?.error ? <span style={{ color: "var(--red)" }}>{found.error}</span> : <><span className="spinner" /> Searching all history…</>}</span>}
            <div className="weeks" title="Commits per week, last 12 weeks">{weeks.map((n, i) => <i key={i} style={{ height: Math.max(2, (n / maxWeek) * 26) }} title={`${n} commit${n === 1 ? "" : "s"}`} />)}</div>
            <span className="spacer" />
          </div>
          <div className="row-flex">
            {([["all", "All", undefined], ["unreleased", "Not released yet", counts.unreleased], ["server", "New on server", counts.server], ["mine", "Mine", undefined], ["releases", "Releases", counts.releases], ...(links ? [["wporg", "Reviews & support", counts.wporg]] : [])] as [Filter, string, number | undefined][])
              .map(([k, label, n]) => <button key={k} className={`chip ${filter === k ? "on" : ""}`} onClick={() => setFilter(k)}>{label}{n != null && <span className="n">{n}</span>}</button>)}
          </div>
        </div>
        {server?.problemKind === "network" && <div className="banner red unrel"><Ic name="cloud" /><span><b>Offline.</b> Showing the log as last read.</span></div>}
        {unread.size > 0 && (
          <div className="banner blue unrel"><Ic name="bell" /><span><b>{unread.size} new commit{unread.size === 1 ? "" : "s"}</b> made outside ReleaseDock. {unread.size === 1 ? "It's" : "They're"} marked read when you leave this tab.</span>
            <button className="btn sm" style={{ marginLeft: "auto" }} onClick={markAllRead}>Mark All Read</button></div>
        )}
        {showMarkers && unreleasedCount > 0 && (
          <div className="banner orange unrel"><Ic name="release" /><span><b>{unreleasedCount} commit{unreleasedCount === 1 ? "" : "s"} to trunk since {stable} {unreleasedCount === 1 ? "isn't" : "aren't"} released yet.</b>{serverOnly > 0 ? ` ${serverOnly} of them only on the server.` : ""}</span>
            <button className="btn sm" style={{ marginLeft: "auto" }} onClick={onNewRelease}>New Release…</button></div>
        )}
        {rows.length === 0 && <div className="feed-end">Nothing matches.</div>}
        {days.map(([day, list]) => {
          const commitsToday = list.filter((r) => r.kind === "commit").length;
          return (
            <div key={day}>
              <div className="day">{day}<span className="sum">{commitsToday} commit{commitsToday === 1 ? "" : "s"}{list.some((r) => r.kind === "commit" && r.c.tag) ? " · release" : ""}</span></div>
              <div className="commits">
                {list.map((r) => {
                  const markers = [];
                  if (showMarkers && r.kind === "commit") {
                    if (!wcPlaced && localRevision != null && r.c.revision <= localRevision) { wcPlaced = true; markers.push(<div key="wc" className="marker wc">Your working copy is at r{localRevision}</div>); }
                    if (!livePlaced && liveRevision != null && r.c.revision <= liveRevision && stable) { livePlaced = true; markers.push(<div key="live" className="marker live">Live on WordPress.org: {stable} (Stable tag)</div>); }
                    if (!newPlaced && unread.has(r.c.revision)) { newPlaced = true; markers.push(<div key="new" className="marker new">New</div>); }
                  }
                  const key = keyOf(r);
                  const sel = current && keyOf(current) === key;
                  return [
                    ...markers,
                    r.kind === "event" ? (
                      <div key={key} data-key={key} className={`commit wp ${sel ? "sel" : ""}`} onClick={() => setSelected(key)}>
                        <div className="line1"><span className="tag purple">{r.e.kind === "review" ? `Review${r.e.stars ? ` ${"★".repeat(r.e.stars)}` : ""}` : "Support"}</span> {r.e.author ?? ""} · {timeFormat.format(r.at)}
                          <span className="acts"><button className="icon-act web" title="Open on WordPress.org" onClick={(ev) => { ev.stopPropagation(); openUrl(r.e.link); }}><Ic name="ext" className="" /></button></span></div>
                        <div className="msg">{r.e.title}</div>
                      </div>
                    ) : (
                      <div key={key} data-key={key} className={`commit ${r.c.tag ? "release" : ""} ${unread.has(r.c.revision) ? "is-new" : ""} ${sel ? "sel" : ""}`} onClick={() => setSelected(key)}>
                        <div className="line1">
                          <span className="r">r{r.c.revision}{unread.has(r.c.revision) && <span className="unread-dot" />}</span> by {r.c.author ?? "unknown"}{r.c.date ? ` · ${timeFormat.format(r.c.date)}` : ""}
                          {r.c.tag && <span className="tag green">tags/{r.c.tag}</span>}
                          {r.c.byReleaseDock && <span className="tag blue">ReleaseDock</span>}
                          {isOnServerOnly(r.c) && <span className="tag blue">New on server</span>}
                          <span className="acts">
                            <button className="icon-act" title="Copy revision" onClick={(ev) => { ev.stopPropagation(); navigator.clipboard.writeText(`r${r.c.revision}`); }}><Ic name="copy" className="" /></button>
                            {links && <button className="icon-act web" title="Open in Trac" onClick={(ev) => { ev.stopPropagation(); openUrl(`${links.trac}/changeset/${r.c.revision}`); }}><Ic name="ext" className="" /></button>}
                          </span>
                        </div>
                        <div className="msg selectable">{r.c.message ? <Linkify text={r.c.message} github={product.githubRepositoryURL} /> : <span className="faint">No message</span>}</div>
                        <div className="chips">
                          {r.c.paths.slice(0, 5).map((p) => <span key={p.path} className={`fchip ${p.action}`}><i>{p.action}</i>{p.path}</span>)}
                          {r.c.paths.length > 5 && <span className="fchip more">+ {r.c.paths.length - 5} files</span>}
                        </div>
                      </div>
                    ),
                  ];
                })}
              </div>
            </div>
          );
        })}
        <div className="feed-end">
          {entries.length >= limit && <button className="btn sm" onClick={() => setLimit((n) => n + 50)}>Load 50 More</button>}
          <div style={{ marginTop: 8 }}>Showing the last {entries.length} commits to {product.slug} only</div>
        </div>
      </div>
      <PaneSplitter id="activity" />
      <div className="detail">{current ? (current.kind === "commit" ? <CommitDetail product={product} c={current.c} serverOnly={isOnServerOnly(current.c)} trac={links?.trac} /> : <EventDetail e={current.e} />) : null}</div>
    </div></div>
  );
}

function CommitDetail({ product, c, serverOnly, trac }: { product: Product; c: ActivityEntry; serverOnly: boolean; trac?: string }) {
  const diff = useAsync(() => screenApi.commitDiff(product.id, c.revision), `${product.id}:${c.revision}`);
  const files = useMemo(() => parseDiff(diff.data ?? ""), [diff.data]);
  const [file, setFile] = useState<string>();
  const [split, setSplit] = useState(false);
  useEffect(() => setFile(undefined), [c.revision]);
  const shown = files.find((f) => f.path === file) ?? files[0];
  const slug = directoryLinks(product.svnRepositoryURL)?.slug;
  const lines = (path: string) => files.find((f) => f.path.endsWith(path) || path.endsWith(f.path));
  return (
    <>
      <div className="d-head">
        <div className="row-flex"><span className="r">r{c.revision}</span>{c.tag && <span className="tag green">tags/{c.tag}</span>}{serverOnly && <span className="tag blue">New on server</span>}</div>
        <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>{c.author ?? "unknown"}{c.date ? <> · <Ago at={c.date} /></> : ""}</div>
      </div>
      <div className="d-body">
        <div className="d-msg selectable">{c.message ? <Linkify text={c.message} github={product.githubRepositoryURL} /> : "No message"}</div>
        <div className="files-list">
          {c.paths.slice(0, 200).map((p) => {
            const f = lines(p.path);
            return (
              <div key={p.path} className={`f ${f ? "pick" : ""} ${shown && f === shown ? "sel" : ""}`} onClick={() => f && setFile(f.path)}>
                <span className={`st ${p.action}`}><i>{p.action}</i></span><span className="ell">{p.path}</span>
                <span className="ln">{f ? <><span className="a">+{f.added}</span> <span className="d">−{f.removed}</span></> : p.action === "D" ? <span className="d">removed</span> : ""}</span>
              </div>
            );
          })}
          {c.paths.length > 200 && <div className="f faint">… {c.paths.length - 200} more</div>}
        </div>
        {diff.loading && !diff.data ? <p className="muted" style={{ marginTop: 10 }}><span className="spinner" /> Reading the change…</p>
          : diff.error ? <p className="selectable" style={{ color: "var(--red)", marginTop: 10 }}>{diff.error}</p>
          : shown ? <>
            <div className="row-flex" style={{ marginTop: 10 }}><span className="spacer" /><WhitespaceToggle /><WrapToggle /><div className="toggle2">
              <button className={!split ? "on" : ""} onClick={() => setSplit(false)}>Inline</button><button className={split ? "on" : ""} onClick={() => setSplit(true)}>Split</button></div></div>
            <DiffView file={shown} split={split} />
          </> : <p className="muted" style={{ marginTop: 10 }}>No text changes to show (folders, copies or binary files).</p>}
        <div className="d-acts">
          <button className="btn sm" onClick={() => navigator.clipboard.writeText(`r${c.revision}`)}>Copy Revision</button>
          {trac && <button className="btn sm web" onClick={() => openUrl(`${trac}/changeset/${c.revision}`)}>Open in Trac ↗</button>}
          {trac && slug && <button className="btn sm web" title="The product's files as they were after this commit" onClick={() => openUrl(`${trac}/browser/${slug}/?rev=${c.revision}`)}>Browse Files at r{c.revision} ↗</button>}
        </div>
      </div>
    </>
  );
}

function EventDetail({ e }: { e: FeedItem }) {
  return (
    <>
      <div className="d-head">
        <div className="row-flex"><span className="tag purple">{e.kind === "review" ? "Review" : "Support thread"}</span>{e.stars ? <span className="stars" style={{ color: "var(--yellow)" }}>{"★".repeat(e.stars)}</span> : null}</div>
        <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>{e.author ?? ""}{e.date ? <> · <Ago at={e.date * 1000} /></> : ""}{e.replies != null ? ` · ${e.replies} repl${e.replies === 1 ? "y" : "ies"}` : ""}</div>
      </div>
      <div className="d-body">
        <div className="d-msg selectable">{e.title}</div>
        <div className="d-acts"><button className="btn sm web" onClick={() => openUrl(e.link)}>Open on WordPress.org ↗</button></div>
      </div>
    </>
  );
}
