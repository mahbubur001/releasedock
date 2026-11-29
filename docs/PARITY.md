# Parity: Swift app → Tauri app

The Tauri app (`desktop/`) replaces the Swift app on macOS only when this list is clear (Phase 6). Source: a
read of both codebases on 2026-11-29. Items marked ✔︎checked were confirmed again by hand; the rest come from
reading the code and should be confirmed when they are worked on.

Status: ✅ present · 🔶 partial · ❌ missing. Swift paths are under `App/Sources/`.

## Release safety (blocks the switch-over, in this order)

1. ✅ **Recovery actions.** Inspect Repository, Abandon and Publish Again… (with its confirmation) in History; the
   recovery card with Inspect Repository in New Release; the launch alert.
2. ✅ ✔︎checked **A prepared release survives leaving New Release.** The screen stays mounted; Overview shows
   “Ready to approve” / “Recovery required” cards, and History offers “Continue in New Release”.
3. ✅ **Failed screen.** Checks, changes, the dirty working-copy card with “Back Up, Revert & Check Again…” and its
   confirmation, and Back / Check Again / Start Over.
4. ✅ ✔︎checked **Publish confirmation.** Swift's sheet word for word, ⌘↩ opens it; Return confirms only on the
   focused Publish button.
5. ✅ **Review screen.** Tiles, What's new, Build, Checks with the passed list, a diff per file, Excluded, and
   “Your approval covers exactly this preview”.
6. ✅ **Release mode follows the product**, the automation note, and “Publish Automatically” through `AutomationGate`.
7. ❌ **Working-copy problem cards.** Folder missing → Check Out Again / Edit. Offline → Try Again. Locked →
   Clean Up (`svn cleanup`). Not a working copy → Edit (`ProductsView.swift:460-480`, `AppModel.swift:319`). The
   Tauri app shows a generic error and has no cleanup command.
8. 🔶 **Checks before starting**: svn installed and a valid template are enforced. The Overview banners
   “Subversion isn't installed” / “needs an update” are still missing.
9. ✅ **Credentials.** Asked during prepare and publish, Swift's sheet text, and the verbatim rejection message.
10. ❌ **History detail.** Status card, Timeline, Package section (source, SHA-256, files, git commit), the
    release's transcript with Copy, and Show Manifest (`ReleaseHistoryView.swift:137-300`).
11. 🔶 **Conflict resolution file by file**, plus Use Server / Keep Mine for All. The sheet opens automatically after
    Update (`ProductsView.swift:560-640`). The Tauri app only resolves all files at once.

## Daily workflow

12. 🔶 **Done screen.** Missing: copyable tag URL, verification detail, “Waiting to go live” with Check Now, the
    GitHub release row with Create / Try Again, and Open Release Confirmation. (View in History is built.)
13. 🔶 Commit message remembered per product ✅; recent templates for the product ❌.
14. ❌ Delete Product (no backend command either), and the Edit… / Delete… right-click menu.
15. ❌ History search and filter chips for each product.
16. ❌ Overview: drop area and Choose Folder… / Choose ZIP…, a New Release… button on product cards, the empty state
    “Add your first product”, and Show All links. 🔶 The “Released this week” count uses `createdAt`, not the
    completion date.
17. ❌ ⌘N New Release (the tooltip mentions it), ⌘1–⌘4 for each section, and a “Check for Updates…” menu item.
18. ❌ Open With and dropping a package on the Dock icon (document types in Info.plist).
19. 🔶 Product page: Show in Finder, Copy SVN URL, “Saved in Keychain” status, Build / Assets / GitHub rows,
    history rows you can click, and Restore disabled while a release runs.
20. 🔶 Sidebar badges for releases waiting for approval and for recoveries.
21. 🔶 New Release when there are no products: “Add Product…” (the Tauri app shows nothing), and the alert “A
    release is in progress”.

## Cosmetic

22. Overview headline variants (“Ready to publish.”, “Welcome to ReleaseDock.”), sidebar toggle, svn problem
    tooltip, a Quit button on the startup error, and the backup shown in Finder after Revert. (The dry-run result is now shown as a full
    review.)

## Already at parity

Settings (all tabs), the Software Update window and toolbar button, Install on Quit, Add/Edit Product (every path and
field), Restore and Bump, Transcript, notifications, the WordPress.org directory check, the launch reconciliation
and its alert, svn detection, ⇧⌘N, ⌘,.
