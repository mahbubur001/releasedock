# Phase 6: moving Mac users from the Swift app to the Tauri app

Status 2026-11-29: **done (option A).** Stable `desktop-v0.4.0` published (Latest release; `latest.json` and
`latest-beta.json` both 0.4.0). Swift 0.3.1 (build 10) published through Sparkle with the new-app notice.
2026-12-03: step 4 done, Swift updates stopped (`release.yml` retired and disabled; appcast kept).

## What "switch-over" means

Today Mac users run the Swift app (`App/`, latest 0.3.0 build 9), which updates itself with Sparkle from
`updates/appcast.xml`. The Tauri app (`desktop/`) runs as a beta from `updates/desktop/latest-beta.json`.
Phase 6 makes the Tauri app the one Mac users run, without losing their products, history or passwords.

Data is already compatible: both apps use the same data folder, SQLite schema and keychain service names,
so nothing has to be imported (the plan's "import" step is not needed).

## Prerequisites (not yet met)

1. Hand checks done (HANDOFF §6), above all: the publish sheet only publishes from its button.
2. At least one real WordPress.org release made with the Tauri beta, verified.
3. A Windows and a Linux trial of the beta (not strictly needed for Mac users, but the stable release
   is for all three).
4. A stable Tauri feed: `updates/desktop/latest.json` (today only `latest-beta.json` exists), from a
   stable `desktop-v0.4.0` release.

## Facts found while preparing

| Topic | Swift app | Tauri app | Consequence |
|---|---|---|---|
| Bundle identifier | `com.releasedock.app` (`project.yml`) | `com.releasedock.desktop` (`tauri.conf.json`) | Two different apps to macOS: both can be installed side by side; a Sparkle swap would replace one with a differently identified app |
| Signing | ad-hoc (`scripts/build-adhoc.sh`) + Sparkle EdDSA on the zip | ad-hoc (`signingIdentity: "-"`) + Tauri updater key | No Developer ID on either side; Gatekeeper warns on first launch of a downloaded copy |
| Updater | Sparkle 2, `SUPublicEDKey` in Info.plist | Tauri updater, minisign key | Sparkle refuses an update that "wouldn't be able to verify future updates" (Sparkle docs, "Upgrading to Sparkle 1.11"); the Tauri bundle has no `SUPublicEDKey` |
| App name | `ReleaseDock.app` | `ReleaseDock.app` | Dragging the new app from its .dmg into Applications asks "Replace?" and swaps the old app out: the migration path. (The user's own Mac already runs the new app from /Applications.) |
| Keychain items | created by the Swift app | read by the Tauri app (same service/account) | macOS may ask once whether the new app may use each saved password (different code signature). To confirm on the user's Mac |

Not confirmed by the documentation: whether Sparkle 2 rejects an update whose bundle identifier differs.
Must be tested before relying on it.

## Options

### A. Final Swift update announces the new app (recommended)
Release Swift 0.3.1 through `release.yml` as usual. On launch it shows one window: "ReleaseDock is now a
new app for Mac, Windows and Linux. Your products and history carry over." with **Download the New App**
(opens the `desktop-v0.4.0` release page or the `.dmg`) and **Later**. Sparkle stays as it is for anyone who
keeps the old app.
- Lowest risk: nothing replaces the user's app automatically; both apps can run against the same data.
- Needs: a small Swift change (one window, verbatim text to be approved as an HTML preview first), a
  CHANGELOG section and an increasing build number, per the release rules.

### B. Sparkle installs the Tauri app in place
Give the Tauri app the Swift app's identifier (`com.releasedock.app`) and a `SUPublicEDKey` entry, then
publish its `.app` as a Sparkle update signed with `SPARKLE_PRIVATE_KEY`.
- Seamless for users, but: changing the Tauri identifier moves its app-specific folders (WebView data,
  updater state) and its notification permission; the Sparkle behaviour with a non-Sparkle bundle must be
  tested end to end on a copy; a mistake strands users on an app that can't update.
- Not recommended without that end-to-end test.

### C. Do nothing automatic
Announce the new app on the website/README; users install it themselves. Simplest, but most users stay on
the old app.

## Steps for option A, once the prerequisites are met

1. ~~Workflow change~~ **Done:** `X.Y.Z` publishes a normal (latest) GitHub release and writes both
   `latest.json` and `latest-beta.json`, so beta users move up too; it needs a `## [X.Y.Z]` CHANGELOG section.
   Then publish stable `desktop-v0.4.0` (user's go-ahead).
2. HTML preview of the Swift announcement window: `design-preview/swift-new-app-notice.html`, waiting for approval.
3. Build the window in `App/`, add the 0.3.1 CHANGELOG section, release via `release.yml`.
4. ~~After a few weeks: stop publishing Swift updates~~ **Done 2026-12-03**; the appcast stays in place so old copies keep working.
