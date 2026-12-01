# Product screen research: Overview, Activity, Releases, Files

Date: 2026-12-01. Builds on `SVN_CLIENTS_RESEARCH.md` (Versions and SmartSVN, P1–P3 list). This round adds
Cornerstone 4, SnailSVN 1.15, TortoiseSVN, Git clients (Tower, Fork, GitHub Desktop, Sublime Merge, GitKraken,
Xcode), hosting and release pages (GitHub, GitLab, Packagist, Sentry, Vercel, Netlify, App Store Connect), and the
WordPress.org APIs and directory rules. The design that follows from it is `design-preview/product-screen-v3.html`.

Items marked *(inferred)* are conclusions, not statements from a source.

## 1. What the four tabs should answer

| Tab | The question it answers | Today |
|---|---|---|
| Overview | Is this product healthy, and what should I do next? | Hero, a short History list, Repository / Working Copy / Release cards |
| Activity | What changed, by whom, and what isn't released yet? | Day-grouped commit feed with unread dots |
| Releases | What is live, how is it doing, and how do versions differ? | A table of tags with Compare and Trac links |
| Files | What is in my working copy, and is it ready to release? | The list of local changes only |

## 2. Findings by tab

### Overview
- **Version, status and freshness in one line**, with relative time and the absolute time on hover — GitHub repo
  home, Primer RelativeTime, GitHub Desktop "Last fetched".
- **Freshness strip**: working-copy revision vs server, "N new on server", last checked, online/offline —
  Cornerstone change badge and Pending Updates, SmartSVN status bar and Transactions arrows.
- **"Needs attention" card** that turns status into a to-do list, one action each — Versions inline capsules,
  GitHub Desktop suggested next steps, Sentry "new / regressed" *(combination inferred)*.
- **Health compared with a baseline** ("this release vs average") — Sentry release details.
- **Stat column** (installs, downloads, rating, open issues, last update) — Packagist, GitHub About.
- **Remote checks are explicit and cached**; the local view is instant — Cornerstone ("Show Repository Status"
  is slow), TortoiseSVN "Check Repository".

### Activity
- **Day groups** with sticky headers; revision, author, time, message, changed-path chips — GitHub commits,
  Versions Timeline, Cornerstone Log.
- **Filter chips**: All, Mine, Others, Newer than working copy, Today/Week/Month — Cornerstone; **token search**
  over message, author, path, revision — Tower, Sublime Merge, Versions 3, TortoiseSVN (`-` exclude, quotes).
- **Markers in the list**: the working-copy revision (TortoiseSVN bold, Cornerstone "working" badge) and the last
  tag, so "unreleased since the last tag" is visible *(inferred)*.
- **Unread** revisions in blue with Mark All Read — SmartSVN Transactions.
- **Detail pane** for the selected commit: full message, changed paths grouped by action, diff on click, Copy
  revision, Browse at revision, Compare with previous — TortoiseSVN Log, Xcode inspector, Sublime Merge.
- **Commit activity bars** for a period — GitHub Pulse, TortoiseSVN statistics.

### Releases
- **Latest release as a card, older tags as a table** — GitHub Releases cards; Sentry/Vercel tables
  *(combination inferred)*.
- **Latest / Stable badge** tied to what is actually served — GitHub "Latest", Packagist.
- **Compare any two versions**: base/compare pickers → changed files plus the commits between — GitHub compare,
  TortoiseSVN Repo-browser.
- **Per-version numbers**: install share per version, downloads since release — Sentry adoption, npm versions.
- **Deployment state** next to each release — Vercel/Netlify statuses, App Store Connect phased release.
- **Rollback** in ReleaseDock stays "Restore Older Version" (ships old code as a *new* version). Re-pointing the
  Stable tag to an older tag (Netlify/Vercel style) is **not** adopted: it breaks the release safety rules.

### Files
- **Changes / All files** toggle; tree with a **dot on folders that contain changes** — Cornerstone 3+, SmartSVN.
- **Filter chips with counts**: Changed, Unversioned, Conflicted, Missing, New on server; name filter with
  "N hidden" — Cornerstone filter bar, SmartSVN toggles.
- **Columns**: local status, server status, revision, size, modified — Cornerstone columns.
- **Diff pane**: inline/split, hide whitespace — GitHub Desktop; **image compare** 2-up / swipe / onion skin —
  GitHub, Fork, TortoiseIDiff. Matters for `/assets` banners, icons and screenshots.
- **State-aware double click**: conflicted → resolve, modified → diff, server-changed → incoming diff — SmartSVN.
- **Discard sends files to the Trash with a confirmation listing them** — GitHub Desktop, TortoiseSVN.
- **Keyboard**: j/k, Return for diff, ⌘K actions — SnailSVN.

## 3. WordPress.org data (verified against live endpoints)

| Source | Gives | Powers |
|---|---|---|
| `api.wordpress.org/plugins/info/1.2/?action=plugin_information&request[slug]=X` (+ `fields[downloaded,icons,stable_tag,blueprints]`) | `active_installs` (rounded), `rating`, `ratings{1..5}`, `num_ratings`, `support_threads`, `support_threads_resolved`, `tested`, `requires`, `requires_php`, `last_updated`, `versions{v: zip}`, `downloaded`, `stable_tag`, `preview_link` | Overview stats, compatibility, Releases download links |
| `api.wordpress.org/themes/info/1.2/?action=theme_information` (+ `fields[versions,active_installs,ratings,trac_tickets]`) | Same idea; no `tested`, no support counts; `trac_tickets{version: #}` | Theme variants of the above; Trac ticket per version |
| `api.wordpress.org/stats/plugin/1.0/downloads.php?slug=X&limit=90` | Downloads per day | Sparkline, downloads chart with release markers |
| `…downloads.php?slug=X&historical_summary=1` | today, yesterday, last week, all time | Overview stat |
| `api.wordpress.org/stats/plugin/1.0/X` | Install share per major.minor version | Releases adoption |
| `api.wordpress.org/stats/themes/1.0/downloads.php?slug=X` | Theme downloads per day | Theme chart |
| `api.wordpress.org/core/version-check/1.7/` | Current WordPress version | "Tested up to is N majors behind" |
| `wordpress.org/support/plugin/X/feed/`, `/reviews/feed/` (RSS) | New threads and reviews | Activity: optional WordPress.org events |

No published rate limits; cache info for about an hour and stats for a day, one request per product
*(inferred)*. Trac returns 403 to scripts, so history comes from `svn log` as today.

**Directory rules that become health signals**
- Tested up to more than 3 majors behind shows the public "hasn't been tested with the latest 3 major releases"
  banner; fixed by a readme-only update (ReleaseDock's existing readme-update release kind).
- Stable tag must point to an existing tag whose readme matches trunk's; trunk as Stable tag is not recommended.
- Since June 2026 every release waits in a security-review cooldown (currently 6 hours) before sites get it;
  blocked releases are emailed to committers.
- Release Confirmation (opt-in) holds new tags until a committer confirms by email; no public API exposes
  pending confirmations, so ReleaseDock can only link to the dashboard.
- Readme limits: short description 150 characters, at most 5 tags, readme under 10 KB.
- Assets: banners 772×250 and 1544×500 (4 MB), icons 128/256 or SVG with PNG fallback (1 MB), screenshots 10 MB,
  CDN refresh up to 6 hours; `assets/blueprints/blueprint.json` for Live Preview.

## 4. What the design adopts

1. Overview: hero with version, status and freshness strip; **Needs attention** list with one action each;
   WordPress.org stats (installs, downloads sparkline, rating breakdown, support, compatibility); recent
   activity and releases previews; repository and release setup below.
2. Activity: search plus filter chips; working-copy and last-release markers; "N commits not released yet"
   banner; detail pane with changed files and diff; optional WordPress.org events (support threads, reviews).
3. Releases: latest-release card (live state, cooldown, installs on this version, what's new, actions);
   downloads chart with release markers; adoption bar; release checks; table of every tag with hover actions;
   Compare sheet (files + commits).
4. Files: Changes/All toggle; filter chips with counts; tree with change dots and server status; diff pane with
   inline/split and image compare modes; readme and assets checks; working-copy actions in one bar.

**Deliberately left out**: branches, merge, locks, changelists, revision graph, re-pointing the Stable tag,
blame (P3), editing files in the app.

## Sources

SVN clients: <https://cornerstone.assembla.com/>, Cornerstone help (working-copy browser, filtering, columns, log
filtering, timeline), <https://www.versionsapp.com/releaseNotes>, <https://docs.syntevo.com/SmartSVN/Latest/Manual/>
(Project Window, Transactions, Tag Browser, Directory Tree and File Table, Log, Revision Graph),
<https://tortoisesvn.net/docs/release/TortoiseSVN_en/> (showlog, wcstatus, repobrowser, revgraph, branchtag, diff,
blame, changelists), SnailSVN on the Mac App Store.

Git and release pages: <https://github.com/cli/cli>, <https://github.com/cli/cli/releases>, GitHub Docs (releases,
comparing commits, activity view, Pulse), <https://docs.gitlab.com/user/project/releases/>,
<https://packagist.org/packages/monolog/monolog>, <https://docs.sentry.io/product/releases/>,
<https://vercel.com/docs/deployments>, <https://docs.netlify.com/deploy/manage-deploys/manage-deploys-overview/>,
App Store Connect phased release, <https://www.git-tower.com/blog/investigating-git-history>,
<https://www.sublimemerge.com/>, <https://fork.dev/blog/>, GitHub Desktop docs, Primer (Blankslate, loading,
RelativeTime).

WordPress.org: <https://codex.wordpress.org/WordPress.org_API>,
<https://developer.wordpress.org/plugins/wordpress-org/how-your-readme-txt-works/>,
<https://developer.wordpress.org/plugins/wordpress-org/alerts-and-warnings/>,
<https://developer.wordpress.org/plugins/wordpress-org/release-confirmation-emails/>,
<https://make.wordpress.org/plugins/2025/08/11/plugin-rollout-phased-releases/>,
<https://wordpress.org/news/2026/06/pts/>,
<https://make.wordpress.org/plugins/2026/09/09/automated-security-review-for-plugin-releases/>,
<https://developer.wordpress.org/plugins/wordpress-org/plugin-assets/>,
<https://developer.wordpress.org/plugins/wordpress-org/previews-and-blueprints/>,
<https://developer.wordpress.org/themes/releasing-your-theme/updating-your-theme/>.
