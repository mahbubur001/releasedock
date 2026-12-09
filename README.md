<p align="center">
  <img src="docs/images/icon-256.png" width="128" height="128" alt="ReleaseDock icon">
</p>

<h1 align="center">ReleaseDock</h1>

<p align="center">
  <strong>WordPress Plugin &amp; Theme Release Manager for macOS, Windows and Linux</strong><br>
  Publish a ZIP or a source folder to WordPress.org SVN — inspected, validated, previewed, committed once, and verified.
</p>

<p align="center">
  <img alt="macOS · Windows · Linux" src="https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Linux-blue">
  <img alt="Rust core" src="https://img.shields.io/badge/core-Rust-orange">
  <img alt="Tauri 2" src="https://img.shields.io/badge/app-Tauri%202-purple">
  <img alt="Tests passing" src="https://img.shields.io/badge/tests-passing-brightgreen">
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-green">
</p>

---

## Why ReleaseDock?

Releasing to WordPress.org means juggling `svn` commands, keeping `trunk`, `tags` and the readme's `Stable tag` in sync, keeping `.git`, `node_modules` and `.DS_Store` out of the release, and hoping nothing times out halfway through. A mistake ships to every site that updates.

ReleaseDock does the whole release for you. It checks everything first, shows you exactly what will change in SVN, then commits once. It never guesses: if anything is unclear, it stops and asks. Between releases it keeps an eye on each product: what changed on the server, what's waiting to be released, and how the live version is doing on WordPress.org.

<p align="center">
  <img src="docs/images/screen-overview.png" width="760" alt="A product's Overview: live version, freshness, Needs attention and WordPress.org numbers">
</p>

## The product screen

Every plugin or theme has four tabs.

**Overview** — what needs doing, at a glance
- The live version and Stable tag, with a freshness line: your working copy's revision, commits on the server you don't have, local changes, and when it was last checked.
- **Needs attention**: each problem with one button — a release waiting for approval, *Tested up to* falling behind WordPress, commits made outside ReleaseDock, unreleased local changes, unresolved support threads. *All clear* when nothing is due.
- **On WordPress.org**: active installs, downloads over 30 days with the trend, rating breakdown, support threads resolved and open, and compatibility with the current WordPress.

**Activity** — what changed, by whom, and what isn't released yet
- Every commit to the product, grouped by day, with search and filters: *Not released yet*, *New on server*, *Mine*, *Releases*, *Reviews & support*.
- Markers show where your working copy is and which version is live; new WordPress.org reviews and support threads appear in the same timeline.
- Select a commit to see its files and its diff, inline or side by side.

<p align="center">
  <img src="docs/images/screen-activity.png" width="760" alt="Activity: commits by day, with the working copy and live version marked, and a commit's files">
</p>

**Releases** — what is live and how it is doing
- The live release with its path to sites (committed → WordPress.org review → GitHub release), *What's new* from your readme changelog, and its downloads since release.
- Downloads per day for 90 days with each release marked, and how active installs split across versions.
- Release checks: the Stable tag points to a real tag, the tag's readme matches trunk, *Tested up to* is current.
- Every version, with **Compare** (the files and commits between any two versions), **Download ZIP**, Trac, and **Restore**.

<p align="center">
  <img src="docs/images/screen-releases.png" width="760" alt="Releases: the live release card, downloads chart and release checks">
</p>

**Files** — what's in your working copy, and is it ready
- The working copy as a tree or as just its changes, with filters and counts (*Changed*, *Unversioned*, *Conflicted*, *Missing*, *New on server*).
- Code diffs inline or side by side; banners, icons and screenshots compared **2-up, swipe or onion skin** against the last committed version.
- readme.txt and directory-asset checks against WordPress.org's limits (Tested up to, 150-character description, 5 tags, 10 KB; banner and icon sizes; Live Preview blueprint).
- **Commit only what you choose**: in *Changes*, tick files, folders or whole `trunk/` and `assets/` groups, then **Commit N Items…** or **Revert N Items…** (backed up first). Recent messages are remembered, and what you typed survives Cancel and a failed commit.
- Delete an unused banner or screenshot from WordPress.org (one file in `assets/`, committed at once), and move files that aren't in SVN (like `.DS_Store`) to the Trash.
- **Show History** for any file (every commit that changed it, with its diff), **Coming from WordPress.org** for files the server has changed, and a full-size diff on double-click or Return. Diffs can hide whitespace changes.
- Update, Clean Up, Free Up Disk Space and Revert All. Diffs wrap long lines (or scroll sideways), and the panes and columns can be resized.

<p align="center">
  <img src="docs/images/screen-files.png" width="760" alt="Files: changes in the working copy, readme and asset checks">
</p>

Right-click a product in the sidebar (or use the toolbar's **⋯**) for everything you can do with it — refresh, update, release, download any version as a ZIP, open it in Finder, Terminal or on WordPress.org, copy its SVN URL, and more. ⌘-click several products to refresh or update them together.

<p align="center">
  <img src="docs/images/screen-product-menu.png" width="560" alt="The product menu with its Working Copy submenu">
</p>

**Everywhere**: ⌘K finds any action or product; Activity searches every commit (words, "phrases", -exclusions); the sidebar can be hidden (⌃⌘S).

## Releasing

**Release from anything**
- Drop a ZIP or a folder, pick one, or open a ZIP with ReleaseDock from your file manager.
- Releasing only ever reads the source. ReleaseDock builds and publishes a cleaned copy (it can run your build command first). The one exception is **Bump Version…**, which edits your development folder after you approve each line it changes.

**Safe package inspection**
- A built-in ZIP reader blocks path traversal, symlinks, duplicate and case-conflicting paths, nested folders, encrypted entries and zip bombs.
- OS junk (`.DS_Store`, `__MACOSX`), VCS folders (`.git`, `.svn`) and dev artifacts (`node_modules`, lock files, CI configs) are excluded automatically. `.distignore` and your own patterns are honoured.
- Archives, binaries and likely secrets (`.env`, private keys, `wp-config.php`) are flagged.

**Versions WordPress agrees with**
- The version is read from the main plugin file or `style.css`, exactly as WordPress core's `get_file_data()` reads it.
- Versions are compared with a port of PHP's `version_compare()`, tested against real PHP.
- Same, older or ambiguous versions are blocked. So is a tag that already exists.

**Exact preview, single commit, verified result**
- **Plugins:** `trunk` is updated and `svn cp trunk tags/<version>` is added; the `/assets` folder (banners, icons, screenshots) can be synced, with correct MIME types and a side-by-side image review.
- **Themes:** the new version gets its own directory, as the Themes handbook describes.
- **Preview:** you see every SVN change and the full diff before anything is committed. Your approval covers exactly that preview; if the working copy changes, you have to approve again.
- **Verification:** after the commit, ReleaseDock checks the server copy file by file (SHA-256), records the revision, watches WordPress.org until the version is live, and can publish a matching GitHub release.

**Small updates without a new version**
- **Update Readme & Assets…** (plugins): raise *Tested up to*, fix the readme or replace banners and icons without a new version. The readme is updated in `trunk` and in the released tag in one commit; a package whose code differs from the released tag is refused.
- **Commit…** (Files → Changes): save work in progress to `trunk` and changed banners, icons or screenshots to `assets/`, in one commit, without releasing it. Sites keep getting the Stable tag. It is refused when the Stable tag is `trunk` or not set, or when the committed readme.txt points the Stable tag at another version, because then the commit would be a release.
- **Restore Older Version…**: when a release breaks sites, ReleaseDock ships an earlier version's code again as a new, higher version. WordPress.org never moves backwards, and released tags are never changed.

**Built for the bad day**
- If a commit times out, crashes or loses its connection, ReleaseDock never retries blindly. It looks up the release's unique ID in the SVN log and continues from what actually happened.
- If the app quits mid-release, it recovers on the next launch.
- A working copy with local changes is never touched without your say-so. Revert and **Fresh Checkout** back everything up first; Fresh Checkout keeps the old working copy in the Trash.
- Every `svn` command ReleaseDock runs is kept in a transcript you can read.

**Three release modes**
- **Dry Run:** does everything except commit.
- **Assisted** (default): stops at the preview and asks for your confirmation.
- **Automatic:** you must enable it for each product. It publishes on its own only if every safety condition holds.

**Secure by default**
- Your SVN password is stored only in the system credential store — macOS Keychain, Windows Credential Manager or the Linux Secret Service — and passed to `svn` through stdin. It never appears on the command line, in svn's own cache, in logs or in manifests.
- No shell is ever involved.
- Updates install only when their signature checks out against the key built into the app.

## Requirements

- **macOS** 13 Ventura or later, **Windows** 10 or 11 (with the WebView2 runtime, built into Windows 11), or a 64-bit **Linux** with WebKitGTK 4.1.
- **Subversion** 1.10 or later:
  - macOS: `brew install subversion`
  - Windows: TortoiseSVN with *command line client tools*, or SlikSVN
  - Linux: `sudo apt install subversion` (or your distribution's package)
- A WordPress.org account with commit access to your plugin or theme, plus an **SVN password** (*Profile → Account & Security → SVN credentials*).

## Installation

Download the latest release from **[github.com/mahbubur001/releasedock/releases](https://github.com/mahbubur001/releasedock/releases)**:

| System | File |
|---|---|
| macOS (Apple silicon and Intel) | `ReleaseDock-<version>-macos-universal.dmg` |
| Windows | `ReleaseDock-<version>-windows-x64-setup.exe` |
| Linux | `ReleaseDock-<version>-linux-x86_64.AppImage` or `ReleaseDock-<version>-linux-amd64.deb` |

- **First launch on macOS:** builds are not notarized yet, so macOS may say it can't verify the developer. Open **System Settings → Privacy & Security** and click **Open Anyway**. On Windows, SmartScreen may ask the same; choose **More info → Run anyway**.
- **Updates:** ReleaseDock checks for new versions and shows **Update** in the toolbar; the update window lists what's new before it installs.
- **Coming from the macOS-only ReleaseDock (0.3.x)?** The new app reads the same data folder, products, history and Keychain items, so everything is already there.

## Getting started

### 1. Add your products

Click **+** at the bottom of the sidebar (or press ⇧⌘N):

- **Search WordPress.org** by name or slug, or paste a plugin page or SVN URL.
- **My Plugins & Themes**: enter your WordPress.org username to list everything you publish, tick several and add them at once.
- **Folder or ZIP**: drop a working copy you already have, your development folder, or a release ZIP.

ReleaseDock then fills in the setup for you — working copy location, development folder, assets folder, build command, GitHub repository and the WordPress.org account with its saved password — and shows where each value came from. Change anything now or later in **Edit Product**. New checkouts are light: trunk and the list of tags for plugins, the current version for themes. **Set Up Manually…** is there for products not in the directory yet.

### 2. Release

Choose **New Release**, pick the product and drop in your ZIP or folder. ReleaseDock inspects, compares, validates, stages and shows the preview. Approve it and it commits once and verifies the result. If your plugin uses WordPress.org **Release Confirmation**, you still confirm the release by email; since 2026, WordPress.org also runs a short security review before sites receive a release.

### 3. Keep an eye on things

The **Overview** of each product tells you what needs attention; **History** lists every release attempt with its timeline, checks, SVN changes and transcript.

## How it works

```
 ZIP / folder ──► Inspect ──► Detect version ──► Snapshot SVN ──► Validate
                                                                     │
           Verify ◄── Commit ◄── Approve ◄── Preview ◄── Stage ◄─────┘
             │
             └──► Manifest · History · WordPress.org check · GitHub release
```

- All release logic lives in a **Rust core** (`rust/`, 11 crates) with no UI code. Integration tests run the real `svn` binary against local repositories laid out like WordPress.org; CI runs on macOS, Windows and Linux.
- The app (`desktop/`) is **Tauri 2** with a React + TypeScript interface on top of the core.
- The original SwiftUI app (`App/`, `Packages/`) is retired; the new app uses the same data and stays compatible with it.

See [ARCHITECTURE.md](ARCHITECTURE.md) and [RELEASE_WORKFLOW.md](RELEASE_WORKFLOW.md) for the services, the state machine and the exact SVN steps, and [rust/PORTING.md](rust/PORTING.md) for how the core was ported.

## Where your data lives

| System | Folder |
|---|---|
| macOS | `~/Library/Application Support/ReleaseDock/ReleaseDockData/` |
| Windows | `%APPDATA%\ReleaseDock\ReleaseDockData\` |
| Linux | `~/.local/share/ReleaseDock/ReleaseDockData/` (or `$XDG_DATA_HOME`) |

```
ReleaseDockData/
├── Products/      SVN working copies managed by ReleaseDock (yours can live anywhere)
├── Staging/       temporary per-release workspaces (cleaned up automatically)
├── Releases/      release manifests (JSON)
├── Backups/       working-copy and database backups
├── Transcripts/   the svn commands each release ran
├── Logs/          diagnostic exports
└── Database/      SQLite database
```

Credentials are never stored here; they live only in the system credential store. **Settings → General → Diagnostics → Export…** writes a support bundle with secrets redacted.

## Troubleshooting

| Problem | What to do |
|---|---|
| "svn unavailable" in the sidebar | Install Subversion (see Requirements), or set the path to `svn` in **Settings**. |
| Authentication failed | Use your WordPress.org **username**, not your email address, and the **SVN password** from your profile. Nothing was committed; enter the credentials and approve again. |
| Working copy has local changes | Look at them in **Files → Changes**: tick them and **Commit…** or **Revert…**, or use **Revert All…**. Reverting backs every changed file up first. |
| The working copy is locked or damaged | **Files → Clean Up**; if that isn't enough, **Fresh Checkout…** from the product menu. |
| Version is not newer / tag already exists | Released versions are permanent. Raise the version in your plugin header (and in `Stable tag`) and try again. |
| Release shows *Recovery Required* | Click **Inspect Repository**. ReleaseDock checks whether the commit landed and either completes the release or tells you it's safe to publish again. |
| Theme release blocked: no released version | A theme's first version must go through [wordpress.org/themes/upload](https://wordpress.org/themes/upload/). |
| Plugin page still shows the old version | WordPress.org reviews each release and rebuilds the page, which can take a few hours. The Releases tab shows where it is. |

## Building from source

You need Rust (stable, via `rustup`), Node.js 22 or later and Subversion. On Linux also: `build-essential pkg-config libdbus-1-dev libwebkit2gtk-4.1-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev`.

```bash
git clone https://github.com/mahbubur001/releasedock && cd releasedock
cd rust && cargo test --workspace          # the core and its tests
cd ../desktop && npm install
npm run tauri dev                          # run the app (Vite on port 1430)
npm run tauri build                        # build an installer for this system
```

- Run against a copy of your data with `RELEASEDOCK_DATA_DIR=/path/to/copy npm run tauri dev`.
- Lint as CI does: `cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings`.
- Maintainers publish through the **desktop-release** GitHub Actions workflow; see [DEVELOPMENT.md](DEVELOPMENT.md#releasing).

## Documentation

| Document | Contents |
|---|---|
| [DEVELOPMENT.md](DEVELOPMENT.md) | Setup per system, daily commands, testing, releasing, conventions |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Modules, services, state machine, persistence |
| [RELEASE_WORKFLOW.md](RELEASE_WORKFLOW.md) | Plugin and theme release steps, recovery |
| [SECURITY.md](SECURITY.md) | Threat model, credential handling, update verification |
| [TESTING.md](TESTING.md) | Test strategy and the failure scenarios covered |
| [rust/PORTING.md](rust/PORTING.md) | The Rust core and its porting rules |
| [CHANGELOG.md](CHANGELOG.md) | Release notes |
| [docs/research/](docs/research/) | Sourced research: WordPress.org SVN and APIs, SVN and Git clients, update security |
| [design-preview/](design-preview/) | HTML previews of every screen design |

## Security

See [SECURITY.md](SECURITY.md). Please report vulnerabilities privately through GitHub Security Advisories rather than in public issues.

## Disclaimer

ReleaseDock is an independent tool. It is not affiliated with or endorsed by WordPress.org or the WordPress Foundation. "WordPress" is a trademark of the WordPress Foundation.

## Contributing

Bug reports, feature requests and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md); report security issues privately as described in [SECURITY.md](SECURITY.md).

## License

ReleaseDock is released under the [MIT License](LICENSE).
