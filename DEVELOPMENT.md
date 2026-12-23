# Development

Two apps share one data folder:

- **Tauri app** (`desktop/` + the Rust core in `rust/`): the cross-platform app, released as `desktop-vX.Y.Z`. This is where new work happens.
- **Swift macOS app** (`App/` + `Packages/ReleaseDockKit`): retired. Its last release, 0.3.1 (build 10), points users to the new app; since 2026-12-03 it gets no more updates.

The Tauri app uses the Swift app's data folder, JSON, SQLite schema and keychain items unchanged. What changed and when is in [CHANGELOG.md](CHANGELOG.md); plans are in `docs/plans/`, research in `docs/research/`, and the porting rules in `rust/PORTING.md`.

## Set up a new computer

**macOS** (the full setup, including the Swift app)
```sh
xcode-select --install                 # plus Xcode 26 or later from the App Store for the Swift app
brew install subversion xcodegen gh node php
curl https://sh.rustup.rs -sSf | sh    # Rust stable 1.85 or later
gh auth login                          # needed for releases and CI
```
`php` is optional: it enables the differential `version_compare` test.

**Windows**
- Rust: install with `rustup` and the MSVC toolchain.
- Node.js 22 or later.
- Subversion command-line tools: install TortoiseSVN with "command line client tools" selected, or SlikSVN.
- The WebView2 runtime. Windows 11 already includes it.

**Linux (Debian/Ubuntu)**
```sh
sudo apt install subversion build-essential pkg-config libdbus-1-dev libwebkit2gtk-4.1-dev libssl-dev \
  libayatana-appindicator3-dev librsvg2-dev
```
Then install Rust with `rustup`, and Node.js 22 or later.

**Check the setup**
```sh
cd rust && cargo test --workspace          # svn integration tests are skipped if svn is missing
cd ../desktop && npm install && npx tsc --noEmit && npm run test
cd src-tauri && cargo check
```

## Layout

```
rust/                     Rust core: 11 rd-* crates (svn, pipeline, store, inspection, validation, …)
desktop/                  Tauri app: React + TypeScript UI in src/, commands in src-tauri/
  scripts/make-e2e.sh     self-contained test setup (local svn repository + data folder)
design-preview/           approved HTML previews; the source for every UI change
updates/desktop/          the Tauri app's update feed (written by desktop-release.yml)
scripts/desktop-feed.py   feed and signature checks used by desktop-release.yml
App/                      Swift app (views, view models, Sparkle/notifications glue)
Packages/ReleaseDockKit/  Swift core library + tests
Config/                   Swift xcconfig files (Local.xcconfig is git-ignored)
project.yml               XcodeGen spec for the Swift app; the .xcodeproj is generated
docs/                     plans, research, parity notes
```

## Daily commands

| What | Command |
|---|---|
| Rust core tests | `cd rust && cargo test --workspace` |
| Lint, as CI runs it | `cd rust && cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings` |
| TypeScript checks and tests | `cd desktop && npx tsc --noEmit && npm run test` |
| Run the Tauri app on your real data | `cd desktop && npm run tauri dev` |
| Run it on a copy of the data | `RELEASEDOCK_DATA_DIR=/path/to/copy npm run tauri dev` |
| Swift app | `xcodegen generate && open ReleaseDock.xcodeproj`, or `xcodebuild -project ReleaseDock.xcodeproj -scheme ReleaseDock -derivedDataPath build/DerivedData build` |
| Swift core tests | `cd Packages/ReleaseDockKit && swift test --parallel` |

Notes for `npm run tauri dev`:
- The dev server uses **port 1430** on `127.0.0.1` (IPv4 on purpose). Port 1420 belongs to another local project.
- When it runs without a terminal (from a script or an agent), keep stdin open: `tail -f /dev/null | npm run tauri dev`. Otherwise Vite exits and the window stays blank.
- It sometimes quits the app by itself; running Vite (`npm run dev`) and `src-tauri/target/debug/releasedock-desktop` separately keeps it up.
- The development CSP is off (`devCsp: null` in `tauri.conf.json`) because Vite injects inline scripts. Production builds keep the strict CSP.
- Dev mode can't show native sheets: the app runs as a bare binary and macOS never puts its alert sheets on screen. To test native dialogs, build a bundle (`npx tauri build --debug --bundles app`) and run `src-tauri/target/debug/bundle/macos/ReleaseDock.app/Contents/MacOS/releasedock-desktop`.

### Check screens in a browser (mock backend)
`npm run mock` (in `desktop/`) serves the UI on http://127.0.0.1:1440 with a mock backend instead of the Tauri app
(`vite.mock.config.ts`, `src/mock/backend.ts`). Nothing touches real data, svn or your screen, so every screen can be
opened, clicked and screenshotted with Playwright. The URL sets up the run:

| Query | Effect |
|---|---|
| `view=<productId>\|<tab>\|<0/1>\|<action>` | Open a product tab (`p-news`, `p-testi`, `p-theme`), optionally starting a working-copy action (`update`, `incoming`, `vacuum`, `revert`, `freshCheckout`, `cleanUp`) |
| `release=<productId>\|<source>\|<mode>\|<1 to publish>` | Run New Release; `publish=hold\|done\|fail` decides how publishing ends |
| `sheet=edit\|<productId>` | Open Edit Product |
| `behind=1`, `stable=trunk`, `changes=0` | WordPress.org has newer commits; trunk's Stable tag is trunk; no local changes |
| `hold=cmd,…`, `fail=cmd:kind:message;…` | Commands that never answer (loading states) or fail with an svn error kind |

At run time, `window.__rdMock.handle(command, fn)` replaces an answer and `window.__rdMock.emit(event, payload)` sends an
event. Keep the mock's data shaped like the real commands (the types in `src/api.ts`).

### End-to-end check without touching real data
```sh
desktop/scripts/make-e2e.sh /tmp/rd-e2e        # prints the product id; needs svn, svnadmin, cargo
                                               # RD_E2E_ASSETS=1 also sets up an assets folder
cd desktop
# Prepare and publish Sample Plugin 1.1.0 to the local file:// repository automatically:
tail -f /dev/null | RELEASEDOCK_DATA_DIR=/tmp/rd-e2e/data \
  RELEASEDOCK_UI_TEST_RELEASE="<id>|/tmp/rd-e2e/plugin-1.1.0|assisted" RELEASEDOCK_UI_TEST_PUBLISH=1 npm run tauri dev
# Open a product tab, with the transcript drawer if the last field is 1:
tail -f /dev/null | RELEASEDOCK_DATA_DIR=/tmp/rd-e2e/data RELEASEDOCK_UI_TEST_VIEW="<id>|activity|1" npm run tauri dev
```
- `RELEASEDOCK_UI_TEST_SETTINGS=<0–5>` opens Settings on that tab at launch (0 General … 5 About).
- `RELEASEDOCK_UI_TEST_SHEET` opens the product sheet: `add`, `checkout`, `manual`, `existing|<path>` or `edit|<product id>`.
- `RELEASEDOCK_UI_TEST_RESTORE=<id>[|auto]` opens Restore (`auto` prepares the suggested restore); `RELEASEDOCK_UI_TEST_BUMP=<id>|<folder>` opens Bump Version.
- Debug builds print every pipeline step to stderr as `ReleaseDock pipeline: <state> <message>` (and `ReleaseDock notification: …`, `ReleaseDock alert: …`), so a headless run can be followed with `tail -F` on its log.
- The `RELEASEDOCK_UI_TEST_*` hooks exist only in debug builds and can publish only to `file://` repositories.
- Screenshots: capture the dev app's window by id (`CGWindowListCopyWindowInfo` filtered by its pid, then `screencapture -l <id>`), never the installed app.

## Releasing

Never publish from a local machine: releases are built and signed by GitHub Actions.

### Tauri app (`desktop-release.yml`)
The workflow builds macOS (universal `.dmg` plus the updater `.app.tar.gz`), Windows (NSIS `-setup.exe`) and Linux (`.AppImage`, `.deb`), then checks every updater signature against the public key before anything is published (`scripts/desktop-feed.py verify`).

1. Add a `## [X.Y.Z] - date` section with `### Added/Changed/Fixed` to `CHANGELOG.md`. A stable version needs one; for a beta (`X.Y.Z-beta.N`) the `notes` input is used without it. Commit and push `main`.
2. Optional test build (installers become workflow artifacts for 7 days; nothing is published):
   `gh workflow run desktop-release.yml -R mahbubur001/releasedock --ref main -f version=X.Y.Z`
3. Publish: the same with `-f publish=true`. This creates the release `desktop-vX.Y.Z` and commits the feed (`updates/desktop/latest.json` or `latest-beta.json`, and `releases.json`) to `main`.
4. When it finishes, `git pull --rebase`. A push made while the workflow runs is rejected until you rebase.

- The version must be newer than every entry in `updates/desktop/releases.json` (SemVer order, so beta.10 > beta.2). The workflow sets it at build time; `tauri.conf.json` stays at 0.1.0.
- GitHub's macOS runners can queue for a long time; re-run a failed job with `gh run rerun <id> --failed`.
- Swift's `v*` tags, `updates/releases.json` and `appcast.xml` are never touched. The Swift release script turns `updates/releases.json` into the Sparkle appcast, so desktop entries there would be offered to Swift users.
- Without signing certificates, macOS Gatekeeper and Windows SmartScreen warn on first install. Updates are still verified with the updater key.

**Updater key (one-time setup).** The private key never leaves your machine except as a repository secret:
```sh
cd desktop
npx tauri signer generate -w ~/.tauri/releasedock-updater.key      # asks for a password
# Save the key file and the password in your password manager now: losing either means
# installed copies can never be updated again.
gh secret set TAURI_SIGNING_PRIVATE_KEY -R mahbubur001/releasedock < ~/.tauri/releasedock-updater.key
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD -R mahbubur001/releasedock          # paste the password
gh variable set RELEASEDOCK_UPDATER_PUBKEY -R mahbubur001/releasedock < ~/.tauri/releasedock-updater.key.pub
```
The public key is a repository **variable**, not a secret: it is built into the app and isn't private.

### Swift app (`release.yml`, retired)
No more Swift releases since 2026-12-03: `release.yml` stops at its first step and is disabled on GitHub. The last release was 0.3.1, build 10; `updates/appcast.xml` stays in place so old copies keep working and can still reach the new-app notice.

## Configuration

Runtime environment variables:

| Variable | Effect |
|---|---|
| `RELEASEDOCK_DATA_DIR` | Absolute path used instead of `~/Library/Application Support/ReleaseDock/ReleaseDockData` |
| `RELEASEDOCK_UI_TEST_*` | Debug-build launch hooks, see the end-to-end check above |
| `RELEASEDOCK_UI_TEST_AUTOPREPARE=1` | Swift debug builds only: run preparation when a package is opened |

Settings only the Tauri app has are stored under `desktop.*` keys (for example `desktop.updates`), never in `app.settings`, which the Swift app rewrites.

Swift app: `Config/Base.xcconfig` holds shared values; copy `Config/Local.xcconfig.example` to `Config/Local.xcconfig` for:

| Setting | Purpose |
|---|---|
| `DEVELOPMENT_TEAM` | Developer ID team for Release builds |
| `SPARKLE_FEED_URL` | HTTPS appcast URL (`https:/$()/host/path` — `//` starts a comment in xcconfig) |
| `SPARKLE_PUBLIC_ED_KEY` | Sparkle EdDSA public key |
| `RELEASEDOCK_GITHUB_REPOSITORY` | Default `owner/name` for update notifications |

## Conventions

- **Behaviour parity with Swift:** user-facing messages are copied verbatim, and release safety rules never change: one commit per release, approval bound to the preview fingerprint, release-ID marker plus log lookup instead of retries, backup before revert, and SHA-256 verification.
- **Design changes:** make an HTML preview in `design-preview/` first and get approval before building. Plain CSS taken from the approved preview, no Tailwind.
- **Rust:** tests first; no `unwrap` in library code; no `unsafe`; `cargo fmt` with width 120; clippy with no warnings. See `rust/PORTING.md`.
- **Don't run `cargo fmt` in `desktop/src-tauri`:** its code isn't rustfmt-formatted, so it rewraps hundreds of unrelated lines. Format new code by hand.
- **Data compatibility:** new fields on shared JSON must be optional or defaulted, and omitted when unset where possible, so the Swift app's data stays readable both ways. Database changes append a migration with the next version; never edit an existing one.
- **Cursor:** the pointing hand on everything clickable (buttons, controls, clickable rows, links) on every platform; the arrow on disabled controls and plain text, the I-beam in text fields. Rows that some screens make clickable get the `pick` class; the selectors are in `desktop/src/styles/app.css`.
- **Processes:** external commands only through the process runner with argument arrays. Never build shell strings. Never log or persist credentials.
- **WordPress.org behaviour** must cite a source in `docs/research/`.
- **Branching and commits:** work directly on `main`. Commit messages: an imperative summary, then a short body explaining why.

## Regenerating the icon

```bash
swift scripts/generate-icon.swift "$PWD"
```
