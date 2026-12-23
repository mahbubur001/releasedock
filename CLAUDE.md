# ReleaseDock

Publishes WordPress.org plugins and themes to SVN safely. Two apps share one data folder:
- `rust/` + `desktop/`: the cross-platform app (Rust core + Tauri 2 + React/TypeScript), released as `desktop-vX.Y.Z`. New work happens here.
- `App/` + `Packages/ReleaseDockKit`: the Swift macOS app, retired: no more updates since 2026-12-03 (last release 0.3.1).

**Start here:** `DEVELOPMENT.md`: how to set up a machine, daily commands, testing, releasing and conventions. What changed and when is in `CHANGELOG.md`; plans are in `docs/plans/`, and the porting rules are in `rust/PORTING.md`.

Working rules:
- Commit directly on `main`. Commit or push only when asked.
- Release only through GitHub Actions, with a CHANGELOG section: `desktop-release.yml` for the Tauri app (the Swift `release.yml` is retired). Never publish from a local machine.
- UI changes start as an HTML preview in `design-preview/`, which the user approves before anything is built. The approved design is `design-preview/layout-v2.html`.
- Keep behaviour identical to the Swift app: messages are copied verbatim, and release safety rules never change.
- Rust: tests first, no `unwrap` in library code, no `unsafe`, fmt width 120, clippy clean. CI runs on macOS, Windows and Linux.
- `npm run tauri dev` uses port 1430 and needs stdin kept open when it runs without a terminal (`tail -f /dev/null | …`).
- Everything clickable (buttons, controls, clickable rows, links) shows the pointing hand on macOS, Windows and Linux; disabled controls keep the arrow, text fields the I-beam. Rows that are only sometimes clickable get the `pick` class (`desktop/src/styles/app.css`).
