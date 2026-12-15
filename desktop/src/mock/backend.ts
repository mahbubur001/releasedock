// The mock backend of the browser test mode (vite.mock.config.ts): answers the UI's commands with test data and
// plays the events a real release or working-copy action sends, so screens can be checked with Playwright.
//
// Shape the run with the URL:
//   ?view=<productId>|<tab>|<0/1 transcript>|<working-copy action>   open a product tab (like RELEASEDOCK_UI_TEST_VIEW)
//   &release=<productId>|<source>|<mode>|<1 to publish>              run New Release (like RELEASEDOCK_UI_TEST_RELEASE)
//   &sheet=<screen>|<argument>                                       open the product sheet, e.g. edit|p-news
//   &hold=cmd,cmd     these commands never answer (to see loading states)
//   &fail=cmd:kind:message;…   these commands fail with that svn error kind
//   &behind=1         WordPress.org has commits the working copy doesn't
//   &publish=hold|done|fail   how approve_and_publish ends (default done); hold stops at 75%
//   &stable=trunk     trunk/readme.txt says Stable tag: trunk
// And at run time: window.__rdMock.emit(event, payload), .handle(command, fn), .calls.

type Handler = (args: Record<string, unknown>) => unknown;
const q = new URLSearchParams(window.location.search);
const listeners = new Map<string, Set<(payload: unknown) => void>>();
const calls: { command: string; args: unknown }[] = [];
const held = new Set((q.get("hold") ?? "").split(",").filter(Boolean));
const failures = new Map((q.get("fail") ?? "").split(";").filter(Boolean).map((f) => {
  const [command, kind, ...message] = f.split(":");
  return [command, { kind, message: message.join(":") || "svn: E170013: Unable to connect to a repository at URL" }] as const;
}));

export function record(command: string, args: unknown) { calls.push({ command, args }); }
export function subscribe(event: string, fn: (payload: unknown) => void) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event)!.add(fn);
  return () => { listeners.get(event)?.delete(fn); };
}
export function emit(event: string, payload: unknown) { listeners.get(event)?.forEach((fn) => fn(payload)); }
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const never = () => new Promise(() => {});
const swiftNow = () => Date.now() / 1000 - 978_307_200;

// ---- Test data ----
const HOME = "/Users/demo";
const products = [
  { id: "p-news", name: "News Ticker for Elementor", slug: "advanced-news-ticker", type: "plugin", svnRepositoryURL: "https://plugins.svn.wordpress.org/advanced-news-ticker",
    workingCopyPath: `${HOME}/svn/advanced-news-ticker`, currentVersion: "1.0.5", releaseMode: "assisted", automationEnabled: false, svnUsername: "habibjh",
    localDevelopmentPath: `${HOME}/dev/advanced-news-ticker` },
  { id: "p-testi", name: "Testimonial Slider and Showcase", slug: "testimonial-slider-and-showcase", type: "plugin", svnRepositoryURL: "https://plugins.svn.wordpress.org/testimonial-slider-and-showcase",
    workingCopyPath: `${HOME}/svn/testimonial-slider-and-showcase`, currentVersion: "3.0.3", releaseMode: "assisted", automationEnabled: false, svnUsername: "radiustheme" },
  { id: "p-theme", name: "Radius Directory Theme", slug: "radius-directory", type: "theme", svnRepositoryURL: "https://themes.svn.wordpress.org/radius-directory",
    workingCopyPath: `${HOME}/svn/radius-directory`, currentVersion: "2.1.0", releaseMode: "assisted", automationEnabled: false },
];
const productOf = (id: unknown) => products.find((p) => p.id === id) ?? products[0];
const REV = 3841604;
/** Mark All Read, or leaving Activity, clears the unread commit until the page reloads. */
let activityRead = false;

const files: Record<string, string> = {
  "trunk/readme.txt": `=== News Ticker for Elementor ===
Contributors: devofwp, habibjh
Tags: elementor, news ticker, breaking news
Requires at least: 5.9
Tested up to: 7.0
Stable tag: ${q.get("stable") ?? "1.0.5"}
Requires PHP: 7.4
License: GPLv2 or later

A news ticker widget for Elementor: show headlines, breaking news and posts in a scrolling bar.

== Changelog ==

= 1.0.5 =
* Fixed: Improved search security.
* Added: Keyboard and screen reader support.
`,
  "trunk/app/Init.php": `<?php
/**
 * Boots the plugin.
 */
namespace RT\\NewsTicker;

final class Init {
\tconst VERSION = '1.0.6';

\tpublic static function boot(): void {
\t\tadd_action( 'elementor/widgets/register', [ __CLASS__, 'widgets' ] );
\t}
}
`,
  "trunk/composer.json": `{\n\t"name": "radiustheme/advanced-news-ticker",\n\t"require": { "php": ">=7.4" }\n}\n`,
  "trunk/assets/js/scripts.min.js": `!function(t){"use strict";t(window).on("elementor/frontend/init",()=>{})}(jQuery);\n`,
};
const change = (path: string, status: string, isConflict = false) => ({ path, status, isConflict, isTreeConflict: false });
// `changes=many`: a mix for the Changes view (design-preview/selective-commit.html): trunk, assets, a new folder, a conflict and a tag edit.
let changed = q.get("changes") === "0" ? [] : q.get("changes") === "many"
  ? [change("trunk/app/Init.php", "modified"), change("trunk/readme.txt", "modified"), change("trunk/blocks", "unversioned"), change("trunk/composer.json", "modified", true),
    change("assets/banner-1544x500.png", "modified"), change("assets/screenshot-3.png", "unversioned"), change("tags/1.0.5/readme.txt", "modified")]
  : [change("trunk/app/Init.php", "modified")];
const statusIn = (path: string) => changed.find((c) => c.path === path)?.status ?? null;
const tree = () => {
  const dirs = ["assets", "tags", "tags/1.0.4", "tags/1.0.5", "trunk", "trunk/app", "trunk/assets", "trunk/assets/js"];
  const entries = [
    ...dirs.map((d) => ({ path: d, name: d.split("/").pop()!, depth: d.split("/").length - 1, dir: true, changesInside: d === "trunk" || d === "trunk/app", status: null, revision: REV })),
    ...Object.keys(files).map((f, i) => ({ path: f, name: f.split("/").pop()!, depth: f.split("/").length - 1, dir: false, size: files[f].length, status: statusIn(f), revision: 3278651, changesInside: false, modified: Date.now() - (i + 1) * 5_400_000 })),
    { path: "assets/banner-1544x500.png", name: "banner-1544x500.png", depth: 1, dir: false, size: 204800, status: statusIn("assets/banner-1544x500.png"), revision: 3278649, changesInside: false },
    ...(q.get("changes") === "many" ? [
      { path: "trunk/blocks", name: "blocks", depth: 1, dir: true, status: statusIn("trunk/blocks"), revision: null, changesInside: false },
      ...["block.json", "render.php", "style.css"].map((f) => ({ path: `trunk/blocks/${f}`, name: f, depth: 2, dir: false, size: 400, status: statusIn("trunk/blocks") && null, revision: null, changesInside: false, keep: !!statusIn("trunk/blocks") })),
      { path: "assets/screenshot-3.png", name: "screenshot-3.png", depth: 1, dir: false, size: 90112, status: statusIn("assets/screenshot-3.png"), revision: null, changesInside: false },
      { path: "tags/1.0.5/readme.txt", name: "readme.txt", depth: 2, dir: false, size: 2048, status: statusIn("tags/1.0.5/readme.txt"), revision: 3841498, changesInside: false },
    ].filter((e) => e.status || ("keep" in e && e.keep)) : []),
  ];
  return entries.sort((a, b) => a.path.localeCompare(b.path));
};
const activity = (n: number) => Array.from({ length: n }, (_, i) => ({
  revision: REV - i * 17 + (q.get("behind") ? 46 : 0), author: i % 2 ? "devofwp" : "habibjh", date: Date.now() - (i + 1) * 3_600_000 * (i ? 30 : 1),
  message: i === 0 ? (q.get("behind") ? "Tested up to 7.1" : "Release News Ticker for Elementor 1.0.5") : `Commit ${i}`, paths: [{ action: "M", path: "/advanced-news-ticker/trunk/readme.txt" }],
  tag: i === 0 && !q.get("behind") ? "1.0.5" : undefined, byReleaseDock: i === 0 && !q.get("behind"),
}));

let releases: Record<string, unknown>[] = [];
const releaseRecord = (productId: string, state: string, extra: Record<string, unknown> = {}) => {
  const p = productOf(productId);
  const next = p.currentVersion!.replace(/(\d+)$/, (n) => String(Number(n) + 1));
  const changes = [
    { path: `tags/${next}`, kind: "added", isDirectory: true, isCopy: true },
    ...Array.from({ length: 16 }, (_, i) => ({ path: `trunk/${["app/Init.php", "readme.txt", "assets/js/app.min.js", "assets/css/style.css"][i % 4].replace(/(\.\w+)$/, i < 4 ? "$1" : `-${i}$1`)}`, kind: "modified", isDirectory: false })),
  ];
  return {
    id: `r-${productId}`, productID: productId, productName: p.name, productType: p.type, releaseKind: "version", state, mode: "assisted",
    version: next, previousVersion: p.currentVersion, errors: [], guidance: [], verifiedNotCommitted: false, createdAt: swiftNow(), transitions: [],
    source: { folder: { path: `${HOME}/dev/${p.slug}` } },
    candidate: { entries: Array.from({ length: 44 }, (_, i) => ({ path: `f${i}.php` })) },
    inspection: { sourceKind: "folder", sha256: "x", includedEntries: Array.from({ length: 44 }, (_, i) => ({ path: `f${i}.php`, kind: "file", size: 8000 })), totalUncompressedSize: 360000, issues: [] },
    validation: { blockOnWarnings: false, results: [
      { check: "readme", name: "Readme", status: "passed", severity: "info", message: "readme.txt parses" },
      { check: "tested", name: "Tested up to", status: "warning", severity: "warning", message: "Tested up to 7.0; WordPress 7.1 is current" },
    ] },
    preview: { changes, diffExcerpt: "", diffTruncated: false, commitMessage: `Release ${p.name} ${next}\n\nReleaseDock-Release-ID: r-${productId}` },
    ...extra,
  };
};
const row = (r: Record<string, unknown>) => ({ id: r.id, productId: r.productID, productName: r.productName, version: r.version, previousVersion: r.previousVersion, state: r.state,
  kind: "version", mode: r.mode, committedRevision: r.committedRevision, verifiedNotCommitted: false, createdAt: Date.now(), updatedAt: Date.now() });

async function pipeline(releaseId: string, steps: [string, string][]) {
  for (const [state, message] of steps) { emit("pipeline-event", { releaseId, state, message, at: Date.now() }); await wait(250); }
}

async function wcProgress(productId: string, count: number, phase: "update" | "revert") {
  const p = { productId, phase: null as string | null, files: 0, added: 0, updated: 0, deleted: 0, conflicted: 0, reverted: 0, path: null as string | null };
  await wait(500);
  for (let i = 0; i < count; i++) {
    p.phase = phase;
    if (phase === "revert") p.reverted++; else { p.files++; if (i % 5 === 4) p.added++; else p.updated++; }
    p.path = Object.keys(files)[i % 4];
    emit("working-copy-progress", { ...p });
    await wait(180);
  }
  return p;
}

const handlers: Record<string, Handler> = {
  app_info: () => ({ version: "0.7.1", platform: "macos", dataFolder: `${HOME}/Library/Application Support/ReleaseDock/ReleaseDockData` }),
  svn_status: () => ({ version: "1.14.5", executable: "/opt/homebrew/bin/svn" }),
  os_version: () => "macOS 26.2",
  products: () => products.map((p) => ({ ...p })),
  releases: () => releases.map(row),
  release: (a) => releases.find((r) => r.id === a.releaseId) ?? null,
  // A real image, as in the app: drags that start on an icon must work (0.8.5 missed this with no image).
  product_icon: () => "/src-tauri/icons/128x128.png",
  product_banner: () => null,
  opened_packages: () => [],
  ui_test_view: () => { const v = q.get("view"); if (!v) return null; const [productId, tab, transcript, action] = v.split("|"); return { productId, tab: tab ?? "overview", transcript: transcript === "1", action: action || null }; },
  ui_test_release: () => { const v = q.get("release"); if (!v) return null; const [productId, sourcePath, mode, publish] = v.split("|"); return { productId, sourcePath, mode: mode ?? "assisted", publish: publish === "1" }; },
  ui_test_sheet: () => { const v = q.get("sheet"); if (!v) return null; const [screen, argument] = v.split("|"); return { screen, argument: argument ?? null }; },
  ui_test_restore: () => null, ui_test_bump: () => null, ui_test_settings: () => null,
  settings: () => ({ updateChannel: "stable", svnExecutablePath: "", notificationsEnabled: true }),
  update_status: () => ({ configured: true, currentVersion: "0.7.1", phase: { kind: "idle" }, channel: "stable", feedUrl: "", prefs: { automaticChecks: true, automaticDownloads: false }, installOnQuit: false }),
  log_ui_error: (a) => { console.warn("UI error:", a.message); },
  // Product screen
  compare_working_copy_with_server: async () => { await wait(900); return q.get("behind") ? { localRevision: REV, serverRevision: REV + 46, behind: true } : { localRevision: REV, serverRevision: REV, behind: false }; },
  working_copy: async () => { await wait(150); return { exists: true, folderExists: true, revision: REV, changes: changed }; },
  working_copy_tree: async () => { await wait(200); return { exists: true, entries: tree(), truncated: false }; },
  activity_status: () => ({ seen: REV, unread: q.get("behind") && !activityRead ? [REV + 46] : [] }),
  mark_activity_read: () => { activityRead = true; },
  activity: async (a) => { await wait(300); return activity(Math.min(Number(a.limit ?? 5), 8)); },
  sync_released_version: () => null,
  released_versions: () => ({ stableTag: "1.0.5", tags: ["1.0.5", "1.0.4", "1.0.3"].map((version, i) => ({ version, revision: REV - i * 1000, date: Date.now() - i * 86_400_000 * 90, author: "habibjh", byReleaseDock: i === 0 })) }),
  directory_stats: () => ({ fetchedAt: Date.now(), data: { info: { name: "News Ticker for Elementor", version: "1.0.5", tested: "7.1", requires: "5.9", activeInstalls: 30, downloaded: 1460, rating: 0, numRatings: 0, ratings: [0, 0, 0, 0, 0], supportThreads: 0, supportThreadsResolved: 0, versions: ["1.0.4", "1.0.5"] },
    downloads: Array.from({ length: 60 }, (_, i) => ({ date: new Date(Date.now() - (60 - i) * 86_400_000).toISOString().slice(0, 10), count: 2 + (i % 7) })), summary: { today: 4, yesterday: 6, lastWeek: 31, allTime: 1460 }, versionShare: [], currentWordpress: "7.1" } }),
  directory_feed: () => ({ fetchedAt: Date.now(), data: [] }),
  product_health: () => ({ release: [], readme: [], readmeFacts: { tested: "7.0", stableTag: q.get("stable") ?? "1.0.5", shortDescriptionLength: 92, tags: 3, bytes: 5200, changelog: ["Fixed: Improved search security."] }, assets: [], majorsBehind: 0, currentWordpress: "7.1" }),
  has_stored_password: () => true,
  older_tags_downloaded: () => false,
  products_sharing_password: () => [],
  transcript: () => [],
  incoming_changes: async () => { await wait(1500); return q.get("behind") ? [{ path: "trunk/readme.txt", status: "modified", local: false }, { path: "assets/banner-1544x500.png", status: "modified", local: false }, { path: "assets/banner-772x250-rtl.png", status: "added", local: false }] : []; },
  file_diff: (a) => `Index: ${a.path}\n===================================================================\n--- ${a.path}\t(revision ${REV})\n+++ ${a.path}\t(working copy)\n@@ -5,7 +5,7 @@\n namespace RT\\NewsTicker;\n \n final class Init {\n-\tconst VERSION = '1.0.5';\n+\tconst VERSION = '1.0.6';\n \n \tpublic static function boot(): void {\n`,
  file_image: () => null,
  commits_between: () => [], compare_versions: () => [],
  commit_diff: (a) => ["trunk/readme.txt", "trunk/app/Init.php"].map((f) => `Index: ${f}\n===================================================================\n--- ${f}\t(revision ${Number(a.revision) - 1})\n+++ ${f}\t(revision ${a.revision})\n@@ -1,4 +1,4 @@\n-old line in r${Number(a.revision) - 1}\n+new line in r${a.revision}\n   indented   line\n context\n`).join(""),
  // Working-copy actions, with svn's per-file progress
  update_working_copy: async (a) => { await wcProgress(String(a.productId), 14, "update"); return { exists: true, revision: REV + 46, changes: changed }; },
  clean_up_working_copy: async () => { await wait(900); },
  vacuum_working_copy: async () => { await wait(1600); return { before: 43_200_000, after: 23_900_000 }; },
  revert_working_copy: async (a) => { await wait(700); await wcProgress(String(a.productId), 2, "revert"); return `${HOME}/Library/Application Support/ReleaseDock/ReleaseDockData/Backups/advanced-news-ticker-2026-12-03`; },
  fresh_checkout: async (a) => { await wait(900); await wcProgress(String(a.productId), 30, "update"); return { backup: null, kept: null }; },
  resolve_conflicts: () => ({ exists: true, revision: REV, changes: [] }),
  // Edit a file
  read_editable_file: async (a) => {
    await wait(200);
    const path = String(a.path);
    const text = files[path] ?? "";
    const stable = q.get("stable") ?? "1.0.5";
    const readOnly = path.startsWith("tags/") ? { kind: "tag", message: "Released versions don't change. To fix the live readme, use Update Readme & Assets." }
      : path.endsWith(".min.js") ? { kind: "minified", message: `Minified file: edit ${path.replace(".min.", ".")} and rebuild.` }
      : stable === "trunk" ? { kind: "stableTrunk", message: "The Stable tag is trunk (or not set): a commit here would release it. Use New Release." } : null;
    return { text, base: path === "trunk/app/Init.php" ? text.replace("1.0.6", "1.0.5") : text, crlf: false, readOnly, stableTag: stable };
  },
  file_blame: async (a) => {
    await wait(700);
    const text = files[String(a.path)] ?? "";
    const who = [[3278649, "devofwp", 400], [3278651, "devofwp", 380], [3841498, "habibjh", 1]] as const;
    const lines = text.split("\n").slice(0, -1).map((t, i) => {
      const [revision, author, days] = i < 4 ? who[0] : i < 9 ? who[1] : i === 9 ? [null, null, 0] as const : who[2];
      return { text: t, revision, author, date: revision ? new Date(Date.now() - days * 86_400_000).toISOString() : null };
    });
    return { lines, messages: { "3278649": "1.0.3 version release", "3278651": "1.0.4 version release, see https://github.com/radiustheme/news-ticker/issues/12", "3841498": "Release News Ticker for Elementor 1.0.5" } };
  },
  write_editable_file: (a) => { files[String(a.path)] = String(a.text); },
  edit_checks: async (a) => { await wait(400); return [
    ...(String(a.path).endsWith(".php") ? [{ state: "ok", text: "PHP syntax is valid (php -l)" }] : []),
    ...(String(a.path).endsWith("readme.txt") ? [{ state: "ok", text: "Stable tag stays 1.0.5" }] : []),
    { state: "ok", text: "Only this file is committed (trunk has 1 other local change)" },
  ]; },
  commit_to_trunk: async () => { await wait(1500); return REV + 98; },
  activity_search: async (a) => { await wait(500); const q = String(a.query).toLowerCase(); const all = activity(60); const entries = all.filter((e) => `r${e.revision} ${e.message} ${e.author}`.toLowerCase().includes(q)); return { entries, searched: all.length, truncated: false }; },
  tag_sizes: async (a) => { await wait(300); return Object.fromEntries((a.versions as string[]).map((v, i) => [v, i === 0 ? 1_480_000 : 1_020_000 - i * 9000])); },
  incoming_diff: async (a) => { await wait(400); return `Index: ${a.path}\n===================================================================\n--- ${a.path}\t(working copy)\n+++ ${a.path}\t(revision ${REV + 46})\n@@ -3,7 +3,7 @@\n Tags: news ticker, elementor\n Requires at least: 6.8\n-Tested up to: 7.0\n+Tested up to: 7.1\n Requires PHP: 7.4\n Stable tag: 1.0.5\n License: GPLv2 or later\n`; },
  file_history: async (a) => { await wait(300); return activity(8).map((e) => ({ ...e, paths: [{ action: "M", path: String(a.path) }] })); },
  commit_changes: async (a) => { await wait(1200); const paths = a.paths as string[]; changed = changed.filter((c) => !paths.includes(c.path)); return REV + 99; },
  revert_files: async (a) => { await wait(800); const paths = a.paths as string[]; changed = changed.filter((c) => !paths.includes(c.path)); return `${HOME}/Library/Application Support/ReleaseDock/ReleaseDockData/Backups/advanced-news-ticker-2026-12-09-revert.diff`; },
  delete_asset: async () => { await wait(1000); return REV + 100; },
  trash_file: async (a) => { await wait(300); changed = changed.filter((c) => c.path !== a.path); },
  asset_folder_copy: () => null,
  // Product sheet
  product_draft: (a) => { const p = productOf(a.productId); return { isNew: !a.productId, svnURLText: p.svnRepositoryURL, githubText: "", excludePatternsText: "", detectionMessage: null,
    product: { ...p, expectedHeaderName: p.name, validation: { blockOnWarnings: false, requireChangelogEntry: true, requireCleanGitTree: false, excludePatterns: [], disabledChecks: [], packageSizeWarningMB: 10 } } }; },
  optional_checks: () => [],
  save_product: () => ({ saved: true, issues: [] }),
  store_credentials: () => undefined,
  // Releases
  source_kind: () => "folder",
  commit_template_problem: () => null,
  release_review: () => ({ automationReasons: [], directoryTracked: true, githubEnabled: false, whatsNew: "Fixed: Improved search security.\nAdded: Keyboard support." }),
  release_asset_images: () => [],
  prepare_release: async (a) => {
    const productId = String(a.productId), id = `r-${productId}`;
    releases = releases.filter((r) => r.id !== id);
    const r = releaseRecord(productId, "detected");
    releases.push(r);
    const v = r.version as string;
    await pipeline(id, [["detected", "Detected the package"], ["inspected", `Inspected 44 files; version ${v}`], ["validated", "All required checks passed (5 warning(s))"],
      ["staged", `Staged 44 files into tags/${v}`], ["previewed", "Preview: 0 added, 16 modified, 0 deleted"]]);
    Object.assign(r, { state: "previewed" });
    return r;
  },
  approve_and_publish: async (a) => {
    const r = releases.find((x) => x.id === a.releaseId)!;
    const id = String(a.releaseId);
    Object.assign(r, { state: "publishing" });
    await pipeline(id, [["approved", "Approved by user"], ["approved", "Re-checking the working copy and repository"], ["publishing", "Committing to https://plugins.svn.wordpress.org/testimonial-slider-and-showcase"]]);
    const outcome = q.get("publish") ?? "done";
    for (let i = 1; i <= 17; i++) {
      const filesSent = Math.max(0, i - 1);
      emit("commit-progress", { releaseId: id, paths: i, totalPaths: 17, filesSent, totalFiles: 16, fraction: Math.min(0.95, i / 18), action: i === 1 ? "Adding" : "Sending", path: `trunk/file-${i}.php` });
      if (outcome === "hold" && filesSent === 12) return never();
      await wait(160);
    }
    if (outcome === "fail") { Object.assign(r, { state: "failed", errors: ["Commit rejected: The repository rejected the commit: Reason the hook gave.\n/plugin/tags/3.0.4/a.js"] }); throw { message: "Commit rejected: The repository rejected the commit: Reason the hook gave.", needsCredentials: false, svnKind: "hookRejected" }; }
    emit("pipeline-event", { releaseId: id, state: "verifying", message: "Verifying the commit", at: Date.now() });
    await wait(400);
    Object.assign(r, { state: "completed", committedRevision: REV + 120, directoryStatus: { state: "pending", checkedAt: swiftNow() } });
    emit("pipeline-event", { releaseId: id, state: "completed", message: `Verified; revision ${REV + 120}`, at: Date.now() });
    return r;
  },
  set_commit_summary: async (a) => {
    await wait(900);
    const r = releases.find((x) => x.id === a.releaseId)!;
    const summary = String(a.summary).trim();
    if (!summary) throw { message: "Enter a summary. The commit message can't be empty.", needsCredentials: false };
    const preview = r.preview as Record<string, unknown>;
    Object.assign(r, { commitSummary: summary, preview: { ...preview, commitMessage: `${summary}\n\nReleaseDock-Release-ID: ${r.id}` } });
    return { ...r };
  },
  cancel_release: (a) => { const r = releases.find((x) => x.id === a.releaseId)!; Object.assign(r, { state: "cancelled" }); return r; },
  cancel_running_release: () => true,
  refresh_directory_status: (a) => releases.find((x) => x.id === a.releaseId),
  version_zip_name: (a) => `${productOf(a.productId).slug}.${a.version}.zip`,
  download_version: async (a) => { emit("download-progress", { productId: a.productId, version: a.version, step: "export" }); await wait(2500); emit("download-progress", { productId: a.productId, version: a.version, step: "zip" }); await wait(1000); },
  sidebar_groups: () => ({ groups: groupOrder(), products: productOrder() }),
  apply_sidebar_groups: (a) => {
    for (const c of a.changes as { productId: string; group: string | null }[]) {
      const p = products.find((x) => x.id === c.productId) as Record<string, unknown>;
      if (c.group) p.group = c.group; else delete p.group;
    }
    savedGroups = [...(a.order as string[])];
    if (a.productOrder) savedProducts = [...(a.productOrder as string[])];
    return { groups: groupOrder(), products: productOrder() };
  },
  set_product_group: (a) => { const p = products.find((x) => x.id === a.productId) as Record<string, unknown>; if (a.group) p.group = a.group; else delete p.group; },
  delete_product: async () => { await wait(2000); },
  reveal_path: () => undefined, open_folder: () => undefined, open_in_terminal: () => undefined,
};

/** The sidebar's group order (sidebar_groups.rs): saved first, then any other group a product names. */
let savedGroups: string[] = [];
let savedProducts: string[] = [];
function productOrder(): string[] {
  const ids = products.map((p) => p.id);
  return [...savedProducts.filter((id) => ids.includes(id)), ...ids.filter((id) => !savedProducts.includes(id))];
}
function groupOrder(): string[] {
  const names = [...savedGroups];
  for (const p of products as { group?: string }[]) if (p.group && !names.includes(p.group)) names.push(p.group);
  return names;
}

const extra = new Map<string, Handler>();

export async function call(command: string, args: Record<string, unknown>): Promise<unknown> {
  record(command, args);
  if (held.has(command)) return never();
  const failure = failures.get(command);
  if (failure) { await wait(300); throw { message: failure.message, needsCredentials: failure.kind === "authenticationFailed", svnKind: failure.kind }; }
  const handler = extra.get(command) ?? handlers[command];
  if (!handler) throw { message: `Mock: ${command} isn't implemented`, needsCredentials: false };
  return handler(args);
}

declare global { interface Window { __rdMock: unknown } }
window.__rdMock = { emit, calls, handle: (command: string, fn: Handler) => extra.set(command, fn), releases: () => releases };
