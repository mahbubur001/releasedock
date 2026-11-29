# Parity: Swift app → Tauri app

The Tauri app (`desktop/`) replaces the Swift app on macOS only when this list is clear (Phase 6). Source: a
read of both codebases on 2026-11-29. Items marked ✔︎checked were confirmed again by hand; the rest come from
reading the code and should be confirmed when they are worked on.

Status: ✅ present · 🔶 partial · ❌ missing. Swift paths are under `App/Sources/`.

## Release safety (blocks the switch-over, in this order)

1. 🔶 **Recovery actions.** Inspect Repository, Abandon and Publish Again… in History and New Release
   (`Views/ReleaseHistoryView.swift:195-201`, `Views/ReleaseWizardView.swift:349`). The backend (`recover_release`,
   `abandon_release`) and the launch alert “A release needs recovery” are built. The buttons wait for the approval of
   `design-preview/recovery.html`.
2. ❌ ✔︎checked **A prepared release is lost when you leave New Release.** Its state is local to `NewRelease.tsx`
   (`useState`, `:40-42`), so switching sections leaves a staged, dirty working copy that nothing in the UI can resume or
   cancel. Swift keeps the wizard in `AppModel` and offers “Continue in New Release” from Overview and History
   (`AppModel.swift:76,146`, `ReleaseHistoryView.swift:204`). This needs the waiting cards on Overview to be clickable.
3. ❌ **Failed screen.** Swift shows the checks and changes, plus “Back Up, Revert & Check Again…” for a dirty working
   copy, with a confirmation, and Back / Check Again / Start Over (`ReleaseWizardView.swift:283-360,538-556`). The
   Tauri app shows only the state and the errors.
4. ❌ ✔︎checked **Publish confirmation wording.** Swift's sheet says “This commits N change(s) in a single revision. A
   released version can't be overwritten.” (or “The released code is not touched.” for a readme update), and the
   button is labelled “Update Readme…” for readme updates, with ⌘↩ (`ReleaseWizardView.swift:633-650`). The Tauri app
   uses `window.confirm` with different text.
5. 🔶 **The Review screen shows less than Swift.** It is missing: summary tiles, What's New, build output, the list
   of passed checks, excluded files, a diff for each file, and “Your approval covers exactly this preview”
   (`ReleaseDetailViews.swift`).
6. ❌ **Release mode follows the product**, the “Automatic publishing is not enabled for this product” note, and the
   `AutomationGate` “Publish Automatically” path (`ReleaseWizardModel.swift:49,77`, `ReleaseWizardView.swift:157,362`).
   The Tauri app sets the mode once when the screen mounts and always approves as the user.
7. ❌ **Working-copy problem cards.** Folder missing → Check Out Again / Edit. Offline → Try Again. Locked →
   Clean Up (`svn cleanup`). Not a working copy → Edit (`ProductsView.swift:460-480`, `AppModel.swift:319`). The
   Tauri app shows a generic error and has no cleanup command.
8. ❌ **Checks before starting**: svn installed and a valid template (`canStart`, `ReleaseWizardModel.swift:70`).
   Also the “Subversion isn't installed” and “needs an update” banners on Overview.
9. 🔶 **Credentials.** Swift asks during prepare as well as on publish, and shows “WordPress.org rejected the SVN
   credentials. Nothing was committed.” word for word.
10. ❌ **History detail.** Status card, Timeline, Package section (source, SHA-256, files, git commit), the
    release's transcript with Copy, and Show Manifest (`ReleaseHistoryView.swift:137-300`).
11. 🔶 **Conflict resolution file by file**, plus Use Server / Keep Mine for All. The sheet opens automatically after
    Update (`ProductsView.swift:560-640`). The Tauri app only resolves all files at once.

## Daily workflow

12. 🔶 **Done screen.** Missing: copyable tag URL, verification detail, “Waiting to go live” with Check Now, the
    GitHub release row with Create / Try Again, Open Release Confirmation, and View in History.
13. ❌ Commit message remembered per product, and recent templates for the product.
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
    tooltip, a Quit button on the startup error, the backup shown in Finder after Revert, and the dry-run result
    shown as a full review.

## Already at parity

Settings (all tabs), the Software Update window and toolbar button, Install on Quit, Add/Edit Product (every path and
field), Restore and Bump, Transcript, notifications, the WordPress.org directory check, the launch reconciliation
and its alert, svn detection, ⇧⌘N, ⌘,.
