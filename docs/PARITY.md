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
7. ✅ **Working-copy problem cards.** Folder missing, offline, locked (Clean Up runs `svn cleanup`) and not a working
   copy, with Swift's wording; Revert uses Swift's confirmation.
8. ✅ **Checks before starting** (svn installed, a valid template) and the Overview banners “Subversion isn't
   installed” / “Subversion needs an update”.
9. ✅ **Credentials.** Asked during prepare and publish, Swift's sheet text, and the verbatim rejection message.
10. ✅ **History detail** (`design-preview/history-detail.html`): list and detail, the Review sections, status card,
    Package, Timeline, the release's transcript with Copy, Show Manifest.
11. ✅ **Conflict resolution file by file**, Use Server / Keep Mine for All; the sheet opens after an Update that
    leaves conflicts.

## Daily workflow

12. ✅ **Done screen** (Swift `ReleaseOutcomeSection`, also in History): copyable tag URL, verification detail,
    “Waiting to go live” with Check Now, the GitHub row with Create / Try Again, guidance, Open Release Confirmation,
    View in History.
13. ✅ Commit message remembered per product, and Templates with “Suggested” and “Used Before” (the product's last
    five).
14. ✅ Delete Product (Swift's confirmation and wording; the svn password is removed too), and the Edit… / Delete…
    right-click menu on sidebar products.
15. ✅ History search (“Version or state”) and a filter chip for each product, with arrow-key selection.
16. ✅ Overview: drop area with Choose Folder… / Choose ZIP…, New Release… on product cards, “Add your first
    product”, and “released this week” by completion date. (“Show All” has no target: layout v2 has no Products
    section; the sidebar lists them.)
17. ✅ ⌘N New Release, ⌘1–⌘4, and “Check for Updates…” in the macOS app menu.
18. ✅ Open With and dropping a ZIP on the Dock icon: Swift's document type (ZIP, Viewer, Alternate) and
    `RunEvent::Opened` → New Release. Built and checked in Info.plist; not yet tried by hand.
19. ✅ Product page: Swift's Repository and Release rows (Copy SVN URL, Show in Finder, “Saved in Keychain”, Build /
    Assets / GitHub), history rows that open History, and Restore disabled while a release runs.
20. ✅ Sidebar badges for releases waiting for approval (New Release) and for recoveries (History).
21. ✅ New Release with no products shows “Add Product…”; the “A release is in progress” alert guards a running
    release.

## Cosmetic

22. ✅ Overview headlines, the svn problem tooltip, Quit on the startup error, and the backup shown in the file
    manager after Revert or resolving conflicts. The sidebar toggle is back: the toolbar's sidebar button or ⌃⌘S (Ctrl+Alt+S on Windows and Linux).

## Already at parity

Settings (all tabs), the Software Update window and toolbar button, Install on Quit, Add/Edit Product (every path and
field), Restore and Bump, Transcript, notifications, the WordPress.org directory check, the launch reconciliation
and its alert, svn detection, ⇧⌘N, ⌘,.
23. ✅ Working Copy section on the product page (Swift `workingCopySection`), plus a new Server row: whether
    WordPress.org has changes for this product the working copy lacks (product last-changed revision vs. the copy's
    revision). Preview: `design-preview/working-copy-section.html`.

## Beyond parity: gaps from `docs/research/SVN_CLIENTS_RESEARCH.md` (reviewed 2026-11-29)

Built for beta.5 (preview `design-preview/beta5-gaps.html`):
1. Side-by-side image compare for `/assets` in Review (research P1 #6).
2. Activity: unread markers, Mark All Read, and a notification for commits made outside ReleaseDock (P1 #3).
3. Preview incoming changes before Update (P2 #12).
4. Sidebar: local-changes count and a red state for unreachable / login failed (P1 #1).

Built for beta.8: Releases tab Compare with trunk / previous and Trac links (P1 #4); Free Space / vacuum
(P2 #19); ⌘R and ⌥⌘U; syntax-coloured review diff (P2 #14).
Not built: **Test Login** (P2 #18). WordPress.org SVN lets anyone read anonymously and only checks the password
on a commit, so there is no read-only way to test it; a wrong password is reported at the first commit, which
then asks again. Rename detection (P2 #15) stays for later.
