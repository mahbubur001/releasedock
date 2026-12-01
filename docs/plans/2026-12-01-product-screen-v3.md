# Plan: Product screen v3 (Overview, Activity, Releases, Files)

Status: **approved 2026-12-01**. Phases 1–5c built on 2026-12-01 (not committed); 5c (Add Product v2) still needs a live click-through; 6 open. Design: `design-preview/product-screen-v3.html`.
Research: `docs/research/PRODUCT_SCREEN_RESEARCH.md`. App: the Tauri app only (`rust/` + `desktop/`); the Swift app is
retiring and does not change.

Rules that apply throughout (CLAUDE.md, `rust/PORTING.md`): Rust tests first, no `unwrap` in library code, no `unsafe`,
fmt width 120, clippy clean, CI on macOS/Windows/Linux. Existing messages are kept verbatim. Release safety rules do
not change: no re-pointing the Stable tag, no writes while a release is staged, every write goes through the pipeline.

## Phase 1 — Data (Rust, tests first) · L

1. **WordPress.org directory client** (`rd-integrations`):
   - `plugin_info(slug)`: `plugins/info/1.2` with `fields[downloaded,icons,stable_tag,blueprints]` →
     installs, rating + breakdown, support threads and resolved, tested, requires, requires_php, last_updated,
     versions, preview link.
   - `theme_info(slug)`: `themes/info/1.2` with `fields[versions,active_installs,ratings,trac_tickets]`.
   - `downloads(slug, days)` and `downloads_summary(slug)` (`stats/plugin/1.0/downloads.php`, themes: `stats/themes/1.0`).
   - `version_share(slug)` (`stats/plugin/1.0/<slug>`; plugins only).
   - `current_wordpress()` (`core/version-check/1.7`).
   - Tests against recorded JSON fixtures (classic-editor, astra) plus error/closed-plugin cases.
2. **Cache** in the shared SQLite settings: info 1 hour, stats 24 hours, keyed by slug; every response carries
   `fetchedAt` so the UI can say "as of 2 hours ago" when offline. One request per product, back off on errors.
3. **Health checks** (pure functions, unit-tested):
   - Tested up to: majors behind the current WordPress (warn at 2, error at 3).
   - Stable tag points to an existing tag; not `trunk`; matches the main file's Version header.
   - `tags/<stable>/readme.txt` matches `trunk/readme.txt` (two `svn cat`, compared).
   - Readme limits: short description ≤ 150 characters, ≤ 5 tags, ≤ 10 KB.
   - Assets: banner/icon/screenshot names, pixel sizes and file-size limits; SVG icon has a PNG fallback;
     `assets/blueprints/blueprint.json` parses.
4. **Activity**: paging for "Load 50 More" (scoped `svn log` with a revision range, never the whole repository);
   commits between two tags for Compare. Optional WordPress.org events from the support and reviews RSS feeds
   (plugins only), behind a setting.
5. **Files**:
   - `working_copy_tree(product, scope)`: entries of trunk, assets and the tag list with local status, revision and
     size (local `svn status -v` + file metadata); server status merged from the cached `svn status -u`
     (only when the user checks the server — it is slow on big copies).
   - `file_diff(product, path)` for one path, and `file_base(product, path)` (`svn cat path@BASE`) for the image
     compare.
6. **Latest-release card data**: derived from the release record and the existing directory-status check
   (committed → verified → served to sites → GitHub). The security-review cooldown has no public API, so the card
   shows "Waiting for WordPress.org" until the directory check sees the version live.

Tauri commands: `directory_overview`, `directory_stats`, `product_health`, `activity_page`, `commits_between`,
`working_copy_tree`, `file_diff`, `file_base`. Each with a typed wrapper in `desktop/src/api.ts`.

## Phase 2 — Overview · M

Hero with banner and freshness strip; **Needs attention** rows (each with one action that opens the existing flow:
readme-only release, Update, Files tab, support link, continue a staged release); WordPress.org stats row with
sparklines and rating breakdown; recent activity and releases previews; Repository and Release setup cards (existing
content, regrouped); Restore and Remove at the bottom. States: loading skeletons, offline (cached "as of"),
not released yet, release in progress.

## Phase 3 — Activity · M

Search and filter chips with counts; working-copy and live-version markers; "N commits not released yet" banner;
detail pane with changed files and the diff; Copy Revision, Compare with previous, Trac; commits-per-week bars;
Load 50 More; optional WordPress.org events. Keyboard: ↑/↓ or j/k to move, Return to open the diff.

## Phase 4 — Releases · M

Latest-release card (status steps, what's new from the readme changelog, numbers, actions); downloads chart with
release markers; active-versions bar; release checks; table of every tag with install share and size and hover
actions; Compare sheet (files + commits between). Download ZIP uses the product-menu command that exists.

## Phase 5 — Files · L

Changes / All Files toggle, name filter, filter chips with counts; tree with change dots and "Here" / "On server"
columns; diff pane (inline/split, hide whitespace); image compare (2-up, swipe, onion skin); readme and assets
checks; working-copy action bar (Update, Clean Up, Free Up Disk Space, Revert All) reusing the existing flows.
State-aware double click: conflicted → resolve, modified → diff, server-changed → incoming diff.

## Phase 5b — Small updates without a new version · M

- **Update Readme & Assets…** in the product menu, the Overview's Needs attention row and Release checks: opens New
  Release with the existing "Readme & Assets Update" kind chosen. Assets-only updates (readme unchanged) already work;
  covered by `assets_only_update_commits_just_the_assets`.
- **Commit to Trunk…** (Files tab, selected files): commits work-in-progress code to `trunk/` without releasing it.
  Pipeline method with the product lock and transcript, not a release record (so the shared data stays readable by
  the Swift app). Refused when: the Stable tag is `trunk` (it would go live), a release is staged, any path is
  outside `trunk/`, or there are conflicts. Shows the diff and the message first; verifies the commit on the server.

## Phase 5c — Add Product v2 · M (design: `design-preview/add-product-v2.html`, approved and built)

- One sheet: **Search WordPress.org** (name, slug, plugin page or SVN URL), **My Plugins & Themes** (all products of a
  WordPress.org username via `query_plugins` / `query_themes` by author, several at once), **Folder or ZIP** (drop a
  working copy, development folder or release ZIP; also on the sidebar and the + button).
- **Detected setup** with the source of each value: working copy location, development folder (~/dev, ~/Sites, Local
  sites), assets folder (.wordpress-org), build command (package.json / composer.json), GitHub remote, WordPress.org
  account and its saved password.
- Adding runs in the background with progress per product; first launch shows the same search in the empty window.
- Kept: Set Up Manually, and every existing check of the current add flow.

## Phase 6 — Finish · S

Light/dark and Windows/Linux checks; keyboard and screen-reader labels; end-to-end run on the sample data
(`desktop/scripts/make-e2e.sh`) with screenshots that show hover and the pointer; HANDOFF and CHANGELOG; beta
release through `desktop-release.yml` when asked.

## Risks

- WordPress.org APIs have no published limits and can be slow: cache, one request per product, never block the
  screen on them.
- `svn status -u` on large working copies is slow: only on explicit "Check Now", cached, scoped to trunk and assets.
- `active_installs` is rounded and themes have no per-version install share: say so in the UI, hide the bar for
  themes.
- Tag size and file count need `svn list -R` per tag: compute lazily for the latest tag only, or drop the column.

## Decisions (2026-12-01)

1. WordPress.org reviews and support threads show in Activity, under their own filter chip.
2. WordPress.org numbers load for the product on screen only, cached (info 1 hour, stats 1 day).
3. The preview is built as shown.
