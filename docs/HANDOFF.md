# Handoff: where the work stands and how to continue

Last updated: 2026-11-26 (end of day). Read this first on a new computer. It is written so that
work can resume at exactly this point, with the same files and the same design.

## 1. Where things stand

| Area | State |
|---|---|
| **Swift macOS app** (`App/`, `Packages/ReleaseDockKit`) | Shipping. Latest release **0.3.0 (build 9)**, 2026-11-26. Stays the production app on Mac until the Tauri app reaches parity. |
| **Rust core** (`rust/`) | **Done** (Phase 3). 11 crates, about 375 tests, CI green on macOS, Windows and Linux (`.github/workflows/rust.yml`). Reads and writes the Swift app's database and files unchanged. |
| **Tauri app** (`desktop/`) | **Phase 4, in progress.** Shell, Overview, product page, History and **New Release (prepare → review → publish → verify)** work on real data. **Parity (2026-11-29):** every item in `docs/PARITY.md` is built except the sidebar toggle. Still to do before Phase 6: check by hand the paths automated UI driving could not reach (see §6). |
| **Design** | Layout v2 approved: `design-preview/layout-v2.html` (open it in a browser). Its CSS is ported into `desktop/src/styles/app.css`. |
| **Plan** | `docs/plans/2026-11-26-layout-v2-and-cross-platform.md`. Phases 1–3 are done; Phase 4 is in progress. |
| **Research** | `docs/research/SVN_CLIENTS_RESEARCH.md` (Versions and SmartSVN study, P1–P3 feature list). |

### Decisions already made
- **Cross-platform stack:** Tauri 2, a Rust core and a React + TypeScript UI.
- **Styling:** plain CSS taken from the approved preview (no Tailwind).
- **UI sources:** the HTML previews in `design-preview/` are the source for the UI. New screens get a preview first, which the user approves before it is built.
- **Branching:** work directly on `main`, no feature branches.
- **Data compatibility:** the Tauri app uses the same data folder and the same JSON, SQLite schema and keychain items as the Swift app.

### Decisions still open
- Crate names: keep `rd-*` or rename to `releasedock-*`. This is cosmetic.
- Code signing for Phase 5: an Apple Developer ID for notarization, and optionally a Windows code-signing certificate.

## 2. Set up a new computer

Clone the repository, then install the following.

**macOS** (the full setup, including the Swift app)
```sh
xcode-select --install                 # plus Xcode 26 or later from the App Store for the Swift app
brew install subversion xcodegen gh node php
curl https://sh.rustup.rs -sSf | sh    # Rust stable 1.85 or later
gh auth login                          # needed for releases and CI
```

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

### Check the setup
```sh
cd rust && cargo test --workspace          # about 375 tests; svn integration tests are skipped if svn is missing
cd ../desktop && npm install && npx tsc --noEmit
cd src-tauri && cargo check
```

## 3. Daily commands

| What | Command |
|---|---|
| Rust core tests | `cd rust && cargo test --workspace` |
| Lint, as CI runs it | `cd rust && cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings` |
| Run the Tauri app on your real data | `cd desktop && npm run tauri dev` |
| Run it on a copy of the data | `RELEASEDOCK_DATA_DIR=/path/to/copy npm run tauri dev` |
| Swift app (macOS) | `xcodegen generate && open ReleaseDock.xcodeproj`, or `xcodebuild -scheme ReleaseDock -configuration Debug -derivedDataPath build/DerivedData build` |
| Swift core tests | `cd Packages/ReleaseDockKit && swift test --parallel` |

Notes for `npm run tauri dev`:
- The dev server uses **port 1430** on `127.0.0.1` (IPv4 on purpose, see §5). Port 1420 belongs to another local project on the first computer.
- When it runs without a terminal (for example from a script or an agent), keep stdin open: `tail -f /dev/null | npm run tauri dev`. Otherwise Vite exits and the window stays blank.
- The development CSP is off (`devCsp: null` in `tauri.conf.json`), because Vite injects inline scripts. Production builds keep the strict CSP.

### End-to-end check without touching real data
```sh
desktop/scripts/make-e2e.sh /tmp/rd-e2e        # prints the product id; needs svn, svnadmin, cargo
cd desktop
# Prepare and publish Sample Plugin 1.1.0 to the local file:// repository automatically:
tail -f /dev/null | RELEASEDOCK_DATA_DIR=/tmp/rd-e2e/data \
  RELEASEDOCK_UI_TEST_RELEASE="<id>|/tmp/rd-e2e/plugin-1.1.0|assisted" RELEASEDOCK_UI_TEST_PUBLISH=1 npm run tauri dev
# Open a product tab, with the transcript drawer if the last field is 1:
tail -f /dev/null | RELEASEDOCK_DATA_DIR=/tmp/rd-e2e/data RELEASEDOCK_UI_TEST_VIEW="<id>|activity|1" npm run tauri dev
```
- `RELEASEDOCK_UI_TEST_SETTINGS=<0–5>` opens Settings on that tab at launch (0 General … 5 About).
- `RELEASEDOCK_UI_TEST_SHEET` opens the product sheet: `add`, `checkout`, `manual`, `existing|<path>` or `edit|<product id>`.
- `RELEASEDOCK_UI_TEST_RESTORE=<id>[|auto]` opens Restore (`auto` prepares the suggested restore);
  `RELEASEDOCK_UI_TEST_BUMP=<id>|<folder>` opens Bump Version.
- Debug builds print every pipeline step to stderr as `ReleaseDock pipeline: <state> <message>`, so a headless run
  can be followed with `tail -F` on its log (for example, wait for `Previewed` or `Completed`).
- The `RELEASEDOCK_UI_TEST_*` hooks exist only in debug builds.
- They can publish only to `file://` repositories.

## 4. Releasing the Swift app (until Phase 6)
1. Write the version's entry in `CHANGELOG.md` (`## [x.y.z] - date` with `### Added/Changed/Fixed`). The update window and the GitHub release show it.
2. Commit and push to `main`.
3. Run the release workflow:
   `gh workflow run release.yml -R mahbubur001/releasedock --ref main -f version=X.Y.Z -f build=N -f notes="…"`
   - The build number must increase. The last release was 0.3.0, build 9.
   - Sparkle signs with the `SPARKLE_PRIVATE_KEY` repository secret. Never publish from a local machine.
4. After the workflow pushes the feed commit, run `git pull`.

## 4b. Releasing the Tauri app (beta, until Phase 6)
Manual workflow `desktop-release.yml`, on standard free runners. It builds macOS (universal `.dmg` plus the updater
`.app.tar.gz`), Windows (NSIS `-setup.exe`) and Linux (`.AppImage`, `.deb`), then checks every updater signature
against the public key before anything is published (`scripts/desktop-feed.py verify`).

**One-time key setup** (the private key never leaves your machine except as a repository secret):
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

**Release:**
1. Optional: a `## [0.4.0-beta.N] - date` section in `CHANGELOG.md` (otherwise the `notes` input is used). Push.
2. Test build (installers become workflow artifacts for 7 days; nothing is published):
   `gh workflow run desktop-release.yml -R mahbubur001/releasedock --ref main -f version=0.4.0-beta.N`
3. Publish: the same with `-f publish=true`. This creates the pre-release `desktop-v0.4.0-beta.N` and commits
   `updates/desktop/latest-beta.json` and `updates/desktop/releases.json` to `main`. Then `git pull`.
- Swift's `v*` tags, `updates/releases.json` and `appcast.xml` are never touched.
- The version must be newer than every entry in `updates/desktop/releases.json` (SemVer order, so beta.10 > beta.2).
- Without signing certificates, macOS Gatekeeper and Windows SmartScreen warn on first install.
  Updates are still verified with the updater key.

## 5. Exactly where work stopped

**Last finished step:** New Release in the Tauri app. In the commit "New Release in the Tauri app…", a sample plugin was prepared, reviewed, published to a local repository and verified.

**In progress (committed, not yet verified):**
- **Product tabs:** `desktop/src/screens/ProductTabs.tsx`, with backend `desktop/src-tauri/src/product_tabs.rs`.
  - **Activity:** svn log for the product only, grouped by day, with A/M/D chips. To support the chips, `rd-svn` now parses each path's action (`changed_path_actions`).
  - **Releases:** `tags/`, newest first by PHP `version_compare`, with the Stable tag from `trunk/readme.txt`.
  - **Files:** working-copy state, with Update, Revert (backed up first) and conflict resolution.
- **Transcript drawer:** `desktop/src/components/Transcript.tsx`.
- **Error boundary:** `desktop/src/components/ErrorBoundary.tsx`, so a crashing screen shows its error instead of a blank window.
- `WorkingCopyState` and `WorkingCopyChange` in `rd-records` are now `Serialize`.

**Blank window: fixed 2026-11-27.** The code was fine; the page never loaded. With `host: false`, Vite bound
only to `[::1]:1430` (what `localhost` resolved to), while the webview could reach `localhost` over IPv4 and got
nothing. Vite now binds `127.0.0.1` and `devUrl` is `http://127.0.0.1:1430`. On the second computer Homebrew's
Node was also broken (built against an older simdjson); `brew upgrade node` fixed it.
UI errors now reach the app log: look for `ReleaseDock UI error:` lines on stderr. Each launch sends one
"UI started" line, so a blank window with no such line means the page didn't load.

**Verified 2026-11-27 with the e2e setup:** Activity (day groups, A chips, tag badge), Transcript drawer (empty
state), Releases (1.0.0 Stable, r1), Files (the "Not checked out yet" state). **Still to verify by hand:** Check Out,
Update, Revert and conflict resolution in Files; the Transcript after svn commands have run; and all tabs on a copy of
real data.

**Small known glitch:** the toolbar sometimes read "Refreshed 5 minutes ago" right after a refresh. The `ago()` helper is correct (checked in Node), so the cause is elsewhere and still unknown.

## 6. Next steps (Phase 4, in order)
**Current order (2026-11-29):** `docs/PARITY.md` is cleared (only the sidebar toggle is left). Previews used:
`recovery.html`, `new-release-safety.html`, `history-detail.html`. Checked on screen with sandbox data: Review, the
publish sheet text, Done, History list and detail, Overview cards and badges, the empty state, the product page, the
app menu. **Check by hand before Phase 6** (automated clicking was not permitted here): the publish sheet confirming
only on its button, Clean Up on a locked working copy (covered by an rd-pipeline test), the conflict sheet, Delete
Product, the right-click menu, ⌘N/⌘1–⌘4, Open With / Dock drop of a ZIP, and real-data migration on the other Mac.
The history of what was built so far:

1. Finish verifying the product tabs (§5): the Files actions, and all tabs on a copy of real data (read-only svn log against WordPress.org is fine).
2. ~~Settings window~~ **Built 2026-11-27** from the approved `design-preview/settings.html`: `desktop/src/settings/Settings.tsx`
   and `desktop/src-tauri/src/settings.rs`. A separate window (label `settings`, `index.html?window=settings`), opened
   with ⌘, or the sidebar gear. Each change is applied on top of the stored `app.settings` JSON, so keys the Swift app
   writes are kept. Seen on screen: Subversion and Updates. **Still to check by hand:** each control on the other tabs
   (notification switch, a bad svn path, Choose… with a non-WordPress folder, saving and removing the token, Export…).
   The Updates tab shows "Disabled" until step 5.
3. ~~Add / Edit Product~~ **Built 2026-11-27** from the approved `design-preview/product-sheet.html`:
   `desktop/src/screens/ProductSheet.tsx` and `desktop/src-tauri/src/products.rs`. Opened with the sidebar “+” or
   ⇧⌘N, and Edit… beside “Repository” on a product's Overview tab. Seen on screen with real svn: Use Existing Working
   Copy (local read, server check, local-change warning) and Edit Product. **Still to check by hand:** Find + Check
   Out & Add, Add Product from an existing copy, Set up manually with Choose… detection, Save with validation
   issues, and the automatic-publishing confirmation.
4. ~~Restore Older Version, Version Bump~~ **Built 2026-11-27** from the approved
   `design-preview/restore-and-bump.html`: `desktop/src/screens/RestoreBump.tsx` and
   `desktop/src-tauri/src/restore_bump.rs`. Restore opens from a new “Release” card on the product's Overview and
   hands over to New Release; Bump opens from the Development folder row and from New Release for folder sources.
   Verified with the e2e setup: publish 1.1.0, then Restore 1.0.0 as 1.1.1 reached the review with the changelog
   entry added and 0 warnings; Bump previewed 1.1.0 → 1.1.1. **Still to check by hand:** Bump's Apply (and its
   refusal after a file changes), and Approve & Publish of a restore. Readme & Assets Update was already in New
   Release; its description now says “and /assets” when the product has an assets folder.
5. ~~App updates~~ **Built 2026-11-27** from the approved `design-preview/updates.html`: `desktop/src-tauri/src/updates.rs`,
   `desktop/src/updates/UpdateWindow.tsx`, and the Updates tab in Settings.
   - Feed: `updates/desktop/latest.json` (Stable) / `latest-beta.json` (Beta), read from raw.githubusercontent.com;
     history from `updates/desktop/releases.json`. **Not** the shared `updates/releases.json`: the Swift release
     script turns that file into the Sparkle appcast, so desktop entries there would be offered to Swift users.
     `.github/workflows/desktop-release.yml` writes these files (see §4b).
   - Signing: the Tauri updater key. The public key is built in from `RELEASEDOCK_UPDATER_PUBKEY` at build time;
     without it, updates are off and Settings shows Swift's "no update signing key" message. **Phase 5:** generate
     the real key (`npx tauri signer generate`), keep the private key and password in a password manager and as
     repository secrets, and set the public key in the release build.
   - Version numbers: decided 2026-11-29, `0.4.0-beta.N` until Phase 6; the final `0.4.0` is the switch-over. The
     workflow sets the version at build time, so `tauri.conf.json` stays at 0.1.0.
   - Prefs only this app has are stored under `desktop.updates` (not `app.settings`, which the Swift app rewrites).
   - Tested against a local feed (throwaway key, `RELEASEDOCK_UPDATE_FEED=http://127.0.0.1:8765/`, run with
     `npm run tauri dev -- --config '{"plugins":{"updater":{"pubkey":"","dangerousInsecureTransportProtocol":true}}}'`
     and `RELEASEDOCK_UI_TEST_UPDATE=1`): the check found the test version and the window loaded its history.
     **Still to check by eye:** the window's look, Download → verify → Ready to install, Skip, Later, and the toolbar.
6. ~~Notifications~~ **Built 2026-11-29:** `desktop/src-tauri/src/notifications.rs` (`tauri-plugin-notification`).
   The pipeline's own messages are delivered as in Swift: dry run complete, released, failed, GitHub release failed,
   and "… is live", from a WordPress.org check every 10 minutes (`release::monitor_directory`, which also refreshes
   the window on `releases-changed`). A background update check announces each new version once, using the
   `update.notifiedVersion` key shared with Swift. Delivery is gated by Settings → notifications. Debug builds log
   `ReleaseDock notification: …` to stderr. Verified with the e2e publish (“Sample Plugin 1.1.0 released”).
   **Still to check by eye:** the macOS banner itself, and the "is live" notification against a real WordPress.org release.
   Note: **don't run `cargo fmt` in `desktop/src-tauri`.** The existing code there isn't rustfmt-formatted (not even
   with `--config-path ../../rust/rustfmt.toml`), so it rewraps hundreds of unrelated lines. Format new code by hand.
7. **Phase 5, in progress (2026-11-29):** `.github/workflows/desktop-release.yml` and `scripts/desktop-feed.py`, see
   §4b. Decided: beta pre-releases only (`desktop-v0.4.0-beta.N`, beta feed only), ad-hoc signed on macOS like the
   Swift app, unsigned on Windows, no Apple Developer ID yet. **Next:** set up the updater key (§4b), run a test
   build, install each platform's build by hand, then publish 0.4.0-beta.1 and check an update from beta.1 to beta.2.
   Then Phase 6: migration (see the plan).

**Dev mode can't show native sheets.** Under `npm run tauri dev`, the app runs as a bare binary, and macOS never puts
its alert sheets on screen. Test native dialogs in a bundle instead: `npx tauri build --debug --bundles app`, then run
`src-tauri/target/debug/bundle/macos/ReleaseDock.app/Contents/MacOS/releasedock-desktop` (with `RELEASEDOCK_DATA_DIR`
if needed). This is how the launch recovery alert was checked. Debug builds log `ReleaseDock alert: …` too.

## 7. Conventions to keep
- **Behaviour parity with Swift:** user-facing messages are copied verbatim, and release safety rules never change. These are: one commit per release, approval bound to the preview fingerprint, release-ID marker plus log lookup instead of retries, backup before revert, and SHA-256 verification.
- **Rust:** port tests first; no `unwrap` in library code; no `unsafe`; `cargo fmt` with width 120; clippy with no warnings. See `rust/PORTING.md`.
- **macOS cursor:** the arrow on buttons and controls; the pointing hand only on links to web pages.
- **Design changes:** make an HTML preview in `design-preview/` first and get approval. Don't use an artifact or document tool for designs.
- **Commit messages:** an imperative summary, then a short body explaining why.
