# Changelog

All notable changes to ReleaseDock are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [0.8.8] - 2026-12-23

The pointing hand shows on everything you can click.

### Changed
- Everything you can click shows the pointing hand when you hover it, on macOS, Windows and Linux: buttons, menus and menu items, checkboxes, sidebar rows, commits, files and releases in lists. Disabled controls keep the arrow, text fields the text cursor.

## [0.8.7] - 2026-12-22

ZIPs that were wrongly blocked go through, and New Release keeps its buttons in view.

### Changed
- New Release keeps its buttons (Inspect & Prepare, Publish, Check Again, Back) at the bottom of the window when the page is longer, so there's no scrolling down to them (design-preview/stopped-checks-actionbar.html).
- Identical check results show as one row with the number of files, e.g. "229 files"; click it to see the paths. A result about one file shows that file under the message. On a stopped release the Checks heading counts the rows, e.g. "5 blocking · 1 warning".

### Fixed
- A ZIP made by a tool that stores only permission bits (no file type) was blocked: every file showed as "Special files (devices, FIFOs, sockets) are not allowed" and the package looked empty. Those entries now count as normal files and folders; real devices, FIFOs and sockets are still blocked.

## [0.8.6] - 2026-12-15

Put your products in your own order by dragging them.

### Added
- Drag a product up or down the sidebar: a blue line shows where it lands, and the order stays (design-preview/sidebar-reorder.html). Dropped between the rows of another group, it moves to that group at that spot. ⌘-click several to move them together; they keep their own order. New products go to the end.
- Sort Products by Name in the sidebar menu goes back to A–Z. Moves and sorting offer Undo.

### Fixed
- A drag that started on a product's icon didn't move: the window took it as an image drag.
- A group you make or rename opens, even if an earlier group with that name was left closed.

## [0.8.5] - 2026-12-15

Arrange the sidebar: drag products between groups, rename and reorder groups, and filter the product list.

### Added
- Sidebar groups you can arrange (design-preview/sidebar-groups.html):
  - Drag a product, or several picked with ⌘-click, onto a group, back to the products without a group, or onto "Drop here for a new group". Holding a drag over a closed group opens it; Escape cancels.
  - Right-click a group heading: Rename Group…, Collapse or Expand, Refresh and Update its products, Move Group Up or Down, Ungroup (Remove Group when it's empty).
  - Double-click a group name to rename it; a name another group has merges the two.
  - New Group… in the sidebar menu makes an empty group that stays until you remove it; ⌘-click a few products for New Group with N Products….
  - A closed group sums up its products' marks (●, ↓, ✎, and a release under way).
  - Every move, rename, merge and Ungroup offers Undo.
- Filter products (⌘F) above the product list; matching groups open while it has text.

## [0.8.4] - 2026-12-15

New Release always starts fresh after a release, the sidebar shows which product a release is for, and a sidebar menu.

### Added
- While New Release is open, the product it is for has a grey row with ✈︎ in the sidebar.
- Right-click the sidebar outside a product: Add Product…, New Release…, Expand All Groups, Collapse All Groups, Refresh All and Hide Sidebar.

### Fixed
- New Release in the sidebar, the toolbar, ⌘N, the product menu and the product screens opened the finished release again instead of a new one. A finished release is now cleared, as in the Swift app; a release under way is never touched.
- After a release, the header said the old version was still live while the outcome below said the new one was live. Check Now and the WordPress.org check now update both.
- Right-clicking in the window no longer offers Reload, which reloaded the window even during a release. Text fields and selected text keep Cut, Copy and Paste.

## [0.8.3] - 2026-12-15

A version released on another computer now shows here, and two fixes in the Files tab.

### Fixed
- A version released on another computer (or with another SVN client) now shows as the live version in the sidebar and on the Overview. ReleaseDock reads it from WordPress.org with each check, like a release does, and the Overview's "Released … · r…" line comes from that version's tag. A saved version is never lowered.
- Files: moving a file svn ignores (like `.DS_Store`) to the Trash now removes it from the list.
- Files: the folder expand and collapse arrows are clearly visible.

## [0.8.2] - 2026-12-13

Commits made outside ReleaseDock are easier to follow: a count on the Activity tab, and looking at them marks them read.

### Added
- The Activity tab shows the count of commits made outside ReleaseDock that you haven't seen (**●1**), like the sidebar.

### Changed
- Looking at Activity marks its new commits as read: they keep their dot, a blue row and a **New** line while you're on the tab, and are marked read when you leave it. A banner says so; Mark All Read stays.
- Clearer sidebar tooltips: "1 commit made outside ReleaseDock. Open Activity to see it." and "Your working copy is behind WordPress.org by 1 file. Update to get it."

## [0.8.1] - 2026-12-09

Small improvements: a version check that prevents endless updates, more in the Releases and Files tables, and sheets you can resize.

### Added
- The product's health checks the released tag's main plugin file: its `Version:` must match the Stable tag, or sites keep being offered the update.
- `{wp}` in commit message templates: the package readme's "Tested up to" (a new preset, "Tested up to WordPress {wp}").
- Releases: a **State** column on every version (Live, Not live, Replaced, or a ReleaseDock release that failed or is still running) and a **Size** column, marked when a version grew by a quarter or more. A tag's size is read once and kept, since released tags never change.
- Files: a **Modified** column with when each file last changed on disk.
- The commit sheet, the commit Review, Compare with Server and the full-size diff can be resized from their corner, and reopen at that size.

### Fixed
- Ending a resize drag (or a text selection) outside a sheet no longer closes it.

## [0.8.0] - 2026-12-09

Commit exactly the changes you choose, see any file's history, search every commit, and find any action with ⌘K.

### Added
- **Choose what to commit**: in Files → Changes, every change has a checkbox, with three-state boxes for folders, for `trunk/` and `assets/`, and for everything. Tick some, then **Commit N Items…** or **Revert N Items…** in the bar that appears. One commit holds trunk and assets changes together; nothing is released. A new folder is committed with everything in it, and shows how many files that is. Space ticks the focused change and ⌘A ticks all.
- **Commit sheet**: lists what goes in by folder, remembers recent messages (**Recent**), keeps your message and ticks after Cancel, a failed commit or a restart, and warns about new files you didn't tick and changes that stay local (they still block New Release). ⌘↩ commits.
- **Revert N Items…**: backs up just the chosen changes, then reverts only them. Right-click a change for **Commit…** or **Revert…** of that one file.
- **Delete from WordPress.org…** (right-click a file in `assets/`): removes an unused banner, icon or screenshot in one commit; if the product's assets folder has the same file, the sheet says to delete it there too.
- **Move to Trash…** (right-click a file that isn't in SVN, such as `.DS_Store`): nothing changes on WordPress.org.
- **Wrap** in diffs (Files, Activity, the commit review): long lines wrap, or scroll sideways when it's off; on by default and remembered.
- The Files tab shows **↑** local changes and **↓** files new on WordPress.org.
- Drag the divider between a list and its detail pane, and the edges of the Files and Releases column headers; sizes are remembered, double-click resets.
- **Show History** (right-click a file): every commit that changed it, newest first, with what each commit did to that file. j/k move; Open in Trac shows the file's Trac log.
- **Coming from WordPress.org**: when the server has a newer version of a file, its detail shows the diff Update would apply.
- Double-click a changed file, press Return or use **Expand** to see its changes full size; j/k or ↑/↓ move through the Files list, ← and → fold and open folders.
- **Hide Spaces** in every diff: changes to spaces, tabs and blank lines are hidden; off by default and remembered.
- **Copy SVN URL** and **Resolve Conflict ▸ Keep Mine / Use WordPress.org's** in a file's right-click menu.
- Activity: **Browse Files at rN** opens Trac's file browser at that revision.
- The sidebar's ↓ mark counts the files WordPress.org has that the working copy doesn't, and a red **Login** mark appears when WordPress.org refused the SVN login in a commit (until a commit works or the product is saved).
- **Find Action** (⌘K): every command for where you are, filtered as you type: go to a product or screen, switch tabs, and everything in the product menu.
- More shortcuts: ⌘D Compare with Server, ⌥⌘1–⌥⌘4 the product tabs, ⌥⌘0 the transcript, ⌃⌘S show or hide the sidebar (Ctrl+Alt on Windows and Linux).
- **Search all history** in Activity: every commit is searched, not just the ones loaded. The history is kept and topped up with only the new commits; use "quotes" for a phrase and -word to leave matches out.
- **Hide the sidebar** with the toolbar's sidebar button (the Swift app's toggle).
- Syntax colouring in every diff (PHP, JavaScript, CSS, JSON and readme headings).

### Changed
- Commit to Trunk… became **Commit…**, which opens Files → Changes. The editor's commit follows the same rules.
- New Release and the History detail are centred in wide windows; the product Overview is capped at 1100 pixels and shows the full WordPress.org banner instead of a cropped strip.
- The working-copy buttons show icons, and the readme card warns when the Stable tag is `trunk` or missing.

### Fixed
- A file renamed and edited in the same release keeps its history: when it is clearly the most alike to a removed file of the same kind, it's committed as a move (only history changes; the committed content is the same).
- Screen readers name every field and switch in Edit Product, and keyboard focus always shows a ring.
- A commit is now also refused when the committed readme.txt points the Stable tag at another version (that changes what sites get), and the Stable tag is compared without regard to case.
- When a commit fails, files it had scheduled for adding or deleting are put back as they were.
- Ignored files are no longer offered for a commit that would refuse them.

## [0.7.4] - 2026-12-03

The original Mac-only ReleaseDock app (the Swift app, last version 0.3.1) is retired.

### Changed
- The Swift app gets no more updates. This app replaces it on Mac, Windows and Linux and uses the same products, release history and saved passwords; the old app's update feed stays online, so a copy that's still installed keeps pointing to this one.
- The app itself is unchanged from 0.7.3.

## [0.7.3] - 2026-12-03

See who changed each line, group your products, and keep file history when files are renamed.

### Added
- **Show Authors**: in the Files tab (beside Edit, or right-click a file), every line with the commit that last changed it: revision, author and when, grouped by commit. Hover a commit to read its message; lines not committed yet are marked.
- **Product groups**: right-click a product → Group to put it in a group (New Group…) or take it out; select several products to move them together. The sidebar lists each group under a heading you can fold.
- **Renamed files keep their history**: when a release renames or moves a file without changing it, ReleaseDock commits it as an svn move, so Trac shows where it came from. Only exact, unambiguous matches are paired.
- **Links in messages**: web addresses in commit messages and changelogs open in the browser; `#123` opens the GitHub issue when the product has a GitHub repository.

### Changed
- The toolbar says when WordPress.org was last checked for the product on screen, and **Refresh required** when that's over 35 minutes old or the check failed.
- Revert and Fresh Checkout name the product, count and list the local changes, and say plainly that the revert itself can't be undone (the backup can bring the changes back).
- In narrow windows the toolbar title shortens instead of running under the tabs.

### Fixed
- Windows: local changes are listed as `trunk/readme.txt` rather than `trunk\readme.txt`, and the working-copy root svn reports is shown with Windows separators.

## [0.7.2] - 2026-12-03

Edit the commit message before you publish, and fixes found by checking every new screen.

### Added
- **Edit the commit message on Review**: the summary line has Edit…; Return saves, Esc cancels. Saving rebuilds the preview, so Publish approves exactly the new message. The ReleaseDock-Release-ID line stays locked: it is how an interrupted commit is found.
- Commit to Trunk keeps your message and file choice after Cancel, and Edit's Review & Commit keeps its message after Back or a failed commit.

### Fixed
- Show Incoming Changes left out files added on WordPress.org.
- The release card said a version was live as soon as it was committed; it now says released until WordPress.org serves it.
- While publishing, the product's sidebar row still said the release was waiting for review.
- After Update Working Copy, the ↓ “server has newer” mark stayed until the next check.
- The Review version label, the operation card text and the passed review checks were styled wrongly by other screens' styles.
- The product menu sometimes greyed out Revert Local Changes before it knew about local changes.
- Every product row showed a spinner during background checks; only checks you start show it now.
- The Credentials row ran off the Repository card; a stopped release's step is red; Remove locks its checkbox while it runs.
- Windows: file paths in the progress card.

## [0.7.1] - 2026-12-03

Always clear which product is being released.

### Changed
- Every step of New Release shows a release card at the top: the product's icon and name, and the version change, such as **3.0.3 → 3.0.4**. The new version says where it is: checking, ready to approve, going out, live (with its revision), or crossed out as not released, with the old version marked as staying live.
- The window title names the release: “Releasing Testimonial Slider 3.0.4”, then “Released …” or “Release stopped: …”.
- While a release runs, the product's sidebar row is tinted and reads “Releasing 3.0.4” instead of showing the release's own staged files as local changes. The New Release badge's tooltip names the products waiting for approval.
- Publishing counts files one way everywhere: “12 of 16 files sent”, and says what is in the commit (“16 changed files and the new tag 3.0.4, in one commit”).
- The Package step says Folder or ZIP; the full path is in its tooltip.

## [0.7.0] - 2026-12-03

Edit a file and commit it to trunk without leaving ReleaseDock, and see what every product menu action is doing.

### Added
- **Edit** a file in trunk: in the Files tab, choose Edit beside a file, right-click it, or press ⌘E. The editor colours PHP, JavaScript, TypeScript, CSS, SCSS, Less, HTML, JSON, Markdown, XML and SVG, YAML, SQL, shell scripts, .htaccess, readme.txt and translation files (.pot/.po), and opens anything else as plain text. Changed lines are marked in the margin against the last committed version; find and replace, bracket matching, multiple cursors and code folding work as in a code editor; tabs or spaces and line endings stay as the file had them.
- Problems show while you type: JSON that doesn't parse, a readme.txt without “Stable tag”, a translation string without `msgstr`.
- **Review & Commit** shows the diff of the one file, checks it (PHP with `php -l` when PHP is installed, readme.txt's Stable tag, JSON) and commits only that file to trunk. The line under the file name says what sites keep getting. Files in released tags, minified files, `vendor/`, conflicted files, and every file while the Stable tag is trunk open read-only with the reason and the right next step.
- **Compare with Server** opens a sheet with your revision and WordPress.org's, the commits you don't have and the files Update would change, with Update Working Copy as the next step.
- **Progress for working-copy actions**: Update, Check Out, Clean Up, Free Up Disk Space, Revert and Fresh Checkout show what they run, the time, and the files svn has received, then the result in the same place — “Updated to r…” with what changed, “Freed 18.4 MB”, or conflicts to resolve.

### Fixed
- Compare with Server showed nothing, and a login or repository error read as “Up to date with WordPress.org”. Every error is now named, on Overview too.
- Show Incoming Changes said “Nothing matches.” while it was still asking WordPress.org, and its spinner was invisible.
- Clean Up from the product menu did nothing when the working copy was locked — the case it is for.
- Spinners shrank to a sliver inside text.
- Refresh, Check Now and Mark Activity as Read showed nothing while they worked; an open Activity tab now updates after Mark Activity as Read.
- Remove from ReleaseDock could be clicked twice while it ran, and its errors were grey.
- Download Version shows its step (export, then zip) and the time.
- Copy said “svn url”; it says “SVN URL”.
- Edit Product shows placeholder rows instead of a blank sheet while it loads.

## [0.6.2] - 2026-12-03

Catches a wrong SVN username before WordPress.org does, shows every product's icon and banner, and lets you download older tags.

### Added
- **SVN username check** in the SVN credentials sheet, Add Product and Edit Product. An email address or a character WordPress.org usernames never have shows a message under the field and keeps Save disabled; WordPress.org SVN only accepts the username. A pasted profile link (profiles.wordpress.org/username) becomes the username, and spaces at the ends are removed.
- **Download older tags** in Edit Product → SVN, off by default. When on, the next Update downloads every tag (every version for a theme). Turning it off keeps tag files already downloaded.
- **Contents** on the product's Repository card: whether the working copy holds every tag or only trunk and assets.

### Fixed
- A product added through ReleaseDock's own checkout showed no icon or banner: its `assets/` folder was left empty unless an assets folder was set. `assets/` is now always downloaded in full; existing working copies fill in at their next Update.
- The package drop zone on New Release and Overview has its border, padding and spacing between buttons.

## [0.6.1] - 2026-12-03

Shows why WordPress.org rejected a release.

### Fixed
- When WordPress.org's pre-commit hook rejects a release, Release stopped now shows everything the hook said, starting with its reason, one line per line. Before, only the last four lines were shown: the end of the hook's file list, without the reason.
- The SVN transcript keeps the start of a long error as well as its end, so the cause is no longer cut off.

## [0.6.0] - 2026-12-02

See how far a release has got, and stop it while it is still safe to.

### Added
- **Cancel Release while checks run**, and while publishing until the commit starts. The running svn command stops and the working copy is restored. Once the commit is being sent, Cancel is locked and says why: stopping a commit halfway is what needs recovery.
- **Live publishing progress**: a progress bar that counts the files svn sends to WordPress.org, with the file being sent and the added, modified and deleted counts.
- **Checks progress**: a progress bar by step (“Step 3 of 5”), the time taken, and an activity timeline that shows what's done, what's running and what comes next.
- A new step rail for Package → Checks → Review → Publish, with the status of each step under it.
- **Add Product** is easier to find: a + on the Products heading and an Add Product… row at the end of the product list. The + in the sidebar footer is gone.

### Fixed
- Add Product finds a plugin or theme by its slug or WordPress.org link even when WordPress.org leaves it out of search (it hides plugins not tested with the last three major WordPress releases).

## [0.5.0] - 2026-12-01

A new product screen that tells you what needs doing, a right-click menu for every product, and a much faster way to add products. Your data, products and saved passwords carry over as they are.

### Added
- **Overview** for each product: the live version with a freshness line (your working copy, commits on the server, local changes, last checked), **Needs attention** with one button per problem, and WordPress.org numbers — installs, downloads, rating, support threads and compatibility with the current WordPress.
- **Activity**: search and filters (Not released yet, New on server, Mine, Releases, Reviews & support), where your working copy is and which version is live, new WordPress.org reviews and support threads, and each commit's diff.
- **Releases**: the live release with its path to sites and *What's new*, downloads with releases marked, install share per version, release checks (Stable tag, tag readme, Tested up to), every version, and **Compare** with the files and commits between two versions.
- **Files**: the working copy as a tree or just its changes, filters with counts, what's new on the server, code diffs inline or side by side, image compare (2-up, swipe, onion skin), and readme and asset checks.
- **Add Product**: search WordPress.org or paste a plugin page or SVN URL, list every product of your WordPress.org username and add several at once, or drop a working copy, development folder or ZIP. The setup — working copy location, development folder, assets folder, build command, GitHub repository and account — is filled in for you.
- **Product menu** (right-click, or ⋯ in the toolbar): refresh, update, release, Update Readme & Assets, restore, Download Version as a ZIP, working-copy actions, Show in Finder, Open in Terminal, Open on WordPress.org, copy the SVN URL, slug or path. ⌘-click several products to refresh or update them together.
- **Commit to Trunk**: save work in progress to trunk without releasing it; refused when the Stable tag is trunk.
- **Fresh Checkout**: backs up local changes and checks the working copy out again, keeping the old one in the Trash.
- **Remove from ReleaseDock** can also move the working copy to the Trash.

### Fixed
- A readme named `README.txt` (any capitalisation) is found for the Stable tag and release checks.
- The app icon is back in the sidebar footer.

### Known limitations
- Not signed with a developer certificate: macOS Gatekeeper and Windows SmartScreen warn on first launch. Updates are still verified with ReleaseDock's own key.

## [0.5.0-beta.1] - 2026-12-01

### Added
- Product screen v3 (Overview, Activity, Releases, Files), designed in `design-preview/product-screen-v3.html`:
  - Overview: freshness strip, Needs attention with one action per problem, WordPress.org numbers (installs,
    downloads, rating, support threads, compatibility), recent activity and releases.
  - Activity: search and filters (Not released yet, New on server, Mine, Releases, Reviews & support), markers for the
    working copy and the live version, WordPress.org reviews and support threads, and each commit's diff.
  - Releases: the live release with its path to sites and what's new, downloads with releases marked, install share
    per version, release checks (Stable tag, tag readme, Tested up to), every version, and Compare (files and commits).
  - Files: the working copy as a tree or its changes, filters with counts, what's new on the server, code diffs
    (inline or split), image compare (2-up, swipe, onion skin), readme and asset checks.
- Product context menu (right-click or the toolbar's ⋯): Refresh, Update, New Release, Update Readme & Assets,
  Restore, Download Version as a ZIP, working-copy actions, Show in Finder, Open in Terminal, Open on WordPress.org,
  Copy, Mark Activity as Read, Edit, Remove; ⌘-click several products to refresh or update them together.
- Fresh Checkout: backs up local changes and checks the working copy out again, keeping the old one in the Trash.
- Commit to Trunk: saves work in progress to trunk without releasing it; refused when the Stable tag is trunk.
- Remove from ReleaseDock can also move the working copy to the Trash.
- Add Product v2: search WordPress.org (or paste a plugin page or SVN URL), list every product of a WordPress.org
  username and add several at once, or drop a working copy, development folder or ZIP. The setup is detected —
  working copy location (next to your other products), development folder, assets folder, build command, GitHub
  repository and the account's saved password — and adding runs in the background. Set Up Manually stays available.

### Changed
- README rewritten for the cross-platform app, with screenshots of the new screens.

### Fixed
- The app icon is back in the sidebar footer.
- A readme named `README.txt` (any capitalisation, as WordPress.org allows) is found for the Stable tag and release checks.

## [0.4.0] - 2026-11-29

ReleaseDock is now one app for macOS, Windows and Linux. It uses the same data folder, products, release history and saved passwords as the earlier Mac app, so there is nothing to move: on a Mac, drag the new ReleaseDock to Applications and choose Replace.

### Added
- Everything the earlier Mac app does, with the same release safety: approval covers exactly the reviewed preview, one commit per release, SHA-256 verification, and recovery that inspects the repository instead of retrying.
- **Working Copy** on the product page: local changes, whether WordPress.org has newer commits, what Update would bring, Update, Revert, Clean Up and Free Space.
- Status marks in the sidebar (local changes, new commits, server ahead, can't reach the server) and a notification for commits made outside ReleaseDock.
- **Activity** with unread commits and Mark All Read; **Releases** compares any version with trunk or the previous one, with links to WordPress.org Trac.
- **Review** shows changed `/assets` images side by side with what's live, and colours the code in the diff.
- The plugin's banner on the product page; credentials can be changed or the saved password removed.
- `http://` WordPress.org SVN addresses are switched to `https://`, including existing working copies.
- Shortcuts: ⌘N, ⇧⌘N, ⌘1–⌘4, ⌘R and ⌥⌘U. Open a ZIP with ReleaseDock, or drop it on Overview, to start a release.

### Known limitations
- Not signed with a developer certificate: macOS Gatekeeper and Windows SmartScreen warn on first launch. Updates are still verified with ReleaseDock's own key.

## [0.3.1] - 2026-11-29

The last update of the Mac-only app.

### Added
- **The new ReleaseDock is ready:** a window on launch (at most once a day) about ReleaseDock 0.4, the new app for Mac, Windows and Linux, with the three steps to switch. It uses the same products, release history and saved passwords. **Get the New ReleaseDock…** in the ReleaseDock menu opens it any time.

## [0.4.0-beta.9] - 2026-11-29

### Fixed
- Release notes in the update window: lines with bold text, code or shortcuts were broken into narrow columns; they now read as normal sentences.
- **View on GitHub** in the update window opens the desktop release (it pointed to a tag that doesn't exist).

## [0.4.0-beta.8] - 2026-11-29

### Added
- **Compare versions** on the Releases tab: each version compares with trunk or with the version before it, listing the files that differ (read from the server), with **Open Full Diff in Trac**. **Trac ↗** browses that version on WordPress.org Trac.
- **Free Space** in the Working Copy section runs `svn cleanup --vacuum-pristines`, removing stored copies of file versions nothing uses any more. Your files don't change.
- Keyboard shortcuts: **⌘R** refreshes (including the WordPress.org checks) and **⌥⌘U** updates the working copy of the product on screen.
- The Review diff colours PHP, JavaScript, CSS and JSON (comments, strings, numbers, keywords, variables) and readme headings.

## [0.4.0-beta.7] - 2026-11-29

### Changed
- WordPress.org SVN URLs always use **https**. A typed `http://plugins.svn.wordpress.org/…` (or `themes.`) URL is converted instead of refused; adopting a working copy checked out over http, or a product saved with an http URL, switches it to https and relocates the working copy (`svn relocate`), so the SVN password is never sent unencrypted. A release relocates such a working copy too, instead of stopping on a URL mismatch. Other servers are left as they are.

## [0.4.0-beta.6] - 2026-11-29

### Added
- The product page shows the product's WordPress.org banner at the top, with the icon over its lower edge like the plugin's directory page. It comes from the assets folder or the working copy's `assets/` (no network); without a banner the header is unchanged.

## [0.4.0-beta.5] - 2026-11-29

### Added
- **Assets side by side in Review:** every changed banner, icon and screenshot in `/assets` is shown as it is live on WordPress.org now and as this release commits it, with pixel and file size. When the file name promises a size (`banner-772x250.png`) and the image differs, Review says so.
- **New commits made outside ReleaseDock:** Activity marks commits you haven't seen with a blue dot, with **Mark All Read**. ReleaseDock checks on launch and every 30 minutes and sends a notification once per new commit (for example from a co-maintainer or the plugin review team), so you see them before releasing.
- **Show incoming changes:** when WordPress.org is ahead, the Working Copy section lists the files Update would change, and marks those you've changed too.
- **Sidebar status:** each product shows ✎ local changes, ● new commits, ↓ server ahead, and a red ! when WordPress.org can't be reached, each with a tooltip.

## [0.4.0-beta.4] - 2026-11-29

### Added
- The Credentials row on a product's page has **Change…** (edit the WordPress.org username or SVN password) and **Remove Saved Password…**. The confirmation names the other products that use the same password.

### Fixed
- Deleting a product, or switching it to another username, no longer removes a saved SVN password that other products with the same username still use.

## [0.4.0-beta.3] - 2026-11-29

### Fixed
- Check for Updates found nothing when the update channel (shared with the Mac app) was Stable: a beta build now always follows the beta feed.
- Check Now in Settings now shows the result (up to date, the new version, or what went wrong) in the Software Update window.

## [0.4.0-beta.2] - 2026-11-29

### Added
- A **Working Copy** section on each product's page: the checked-out revision, Clean or the number of local changes (with the file list), and Update and Revert right there.
- ReleaseDock checks whether WordPress.org has changes your working copy doesn't have yet (one read-only `svn info` on launch and when you press ↻). The product shows “↓ Newer changes on WordPress.org” and a ↓ in the sidebar; Update brings them in. Commits by other plugins in the shared repository don't count.

### Fixed
- Add Product failed with “missing field `product_type`” when checking out or using an existing working copy.

## [0.4.0-beta.1] - 2026-11-29

First beta of the cross-platform ReleaseDock for macOS, Windows and Linux. It uses the same data folder as the Mac app, so your products and release history carry over.

### Added
- Everything the Mac app does: Overview, products, New Release (prepare, review, publish, verify), History, Settings and the Software Update window.
- Release safety as in the Mac app: approval covers exactly the reviewed preview, one commit per release, SHA-256 verification, and recovery that inspects the repository instead of retrying.
- A release you prepared waits in New Release while you look elsewhere; Overview shows it as Ready to approve.
- History shows each release in full: checks, changes, package, timeline and the svn transcript.
- Working copy problems explain themselves with a fix (Check Out Again, Try Again, Clean Up), and conflicts are resolved file by file.
- Open a ZIP with ReleaseDock, or drop it on Overview, to start a release.

### Known limitations
- Not signed with a developer certificate: macOS Gatekeeper and Windows SmartScreen warn on first launch. Updates are still verified with ReleaseDock's own key.

## [0.3.0] - 2026-11-26

### Added
- **Transcript** of every `svn` command ReleaseDock runs for a release or a working-copy action: the command, exit code, duration and the end of its output. It appears in each release's report and from the terminal button on a product's Working Copy section. Passwords go through stdin and never appear.
- **Commit message templates** in New Release: write the summary with `{name}`, `{slug}`, `{version}` and `{previous}`, pick from suggested or earlier templates, and each product remembers its last one. ReleaseDock still adds its release ID on the next line so an interrupted commit can be found.
- Clear explanations with a fix for common problems: a missing working copy folder (Check Out Again), an unreachable SVN server (Try Again), a locked working copy (Clean Up), a folder that isn't a working copy, and Subversion not installed or too old (copy the Homebrew command, Check Again).
- Version Bump and Restore Older Version keep what you typed when you cancel or something fails, and bring it back when you reopen them.

### Fixed
- Revision numbers no longer show digit grouping (`r3822484`, not `r38,22,484`).
- The app name and version at the bottom of the sidebar no longer wrap next to the Settings button.

## [0.2.3] - 2026-11-25

### Added
- Products show their WordPress.org icon on Overview, Products, New Release and History, taken from the product's assets folder or the SVN working copy's `assets/` folder. Animated GIF icons use their most detailed frame.
- When a new ReleaseDock version is found, **Update found** and an **Update** button appear at the top right of the toolbar. The update window lists what's new in every version since yours, grouped as New, Improved and Fixed, then downloads, verifies and relaunches with progress.
- Settings is its own window, opened with ⌘, or the gear beside the app name at the bottom of the sidebar, with General, Subversion, Checks, Accounts, Updates and About tabs. Changes apply as you make them.

### Changed
- Update checks read the signed update feed instead of the GitHub API, so they no longer stop at GitHub's rate limit. The GitHub repository and token settings for app updates are gone.
- The Updates and Settings sidebar items and the update banner on Overview are removed.
- Updates that Sparkle downloads in the background can be installed right away from the toolbar instead of only on quit.

### Fixed
- The beta update channel is applied at launch, not only after changing it in Settings.

## [0.2.2] - 2026-11-24

### Added
- **Working copy** on each product page: its revision and whether it is clean, has local changes or has conflicts, with the list of changes. **Update** runs `svn update` (or the first checkout) and keeps local changes; **Revert…** backs everything up and matches the server.
- Conflicts after an update open a sheet with one choice per file: the WordPress.org version (your file is backed up first) or yours. Update and resolve are refused while a release is staged.
- New Release: **Back** returns to Package with the same product, package and mode (a staged release is cancelled and the working copy restored), and **Check Again** runs every check again on the same package.
- A release that stopped on a dirty working copy shows the changes and **Back Up, Revert & Check Again…**.

### Changed
- New Release picks the product from a **Change** menu on a single card instead of a grid of cards.
- Cancelling a staged release no longer writes a backup when the working copy still matches the preview; only hand edits are backed up.

## [0.2.1] - 2026-11-24

### Fixed
- 0.2.0 could not be installed from inside the app ("The update is improperly signed"): it was signed with an old Sparkle key instead of the app's key. 0.2.1 contains the same changes, correctly signed. The release script now refuses to publish an update whose signature does not verify with the public key built into the app.

## [0.2.0] - 2026-11-24

### Added
- Readme & Assets Update for plugins: update `readme.txt` (and `/assets`) of the released version in trunk and its tag without publishing a new version, e.g. to raise "Tested up to". The package must be the released version; any code difference from the released tag is refused. Dry run, preview, approval, single commit, verification and uncertain-commit recovery work as for version releases.
- "Tested up to" is compared with the current WordPress release from api.wordpress.org and warns when it is behind, as WordPress.org's Plugin Check does. A plugin header "Tested up to" that differs from the readme also warns. Without a connection, only the format is checked.
- After a release is committed, ReleaseDock follows the WordPress.org directory until it offers the new version (every 10 minutes for 3 days, or **Check Now** in the report) and notifies you when it is live. The report shows Waiting, Live, Not listed or a newer version, and the guidance mentions the security review period WordPress.org applies before distributing releases.
- Code checks on the staged release candidate, before the SVN working copy is touched: PHP syntax (`php -l`, blocks on parse errors) and, with a local WordPress install set in Settings, WordPress.org's Plugin Check (`wp plugin check`, reported as warnings). Both are optional checks that can be turned off per product; lint is skipped when the local PHP is older than the plugin's Requires PHP.
- Deeper readme checks, matching the WordPress.org directory parser: short description over 150 characters, missing short description (including one swallowed as a header because it contains ":" directly under the headers), missing Description section, sections longer than WordPress.org keeps (2,500 words; 5,000 for Changelog and FAQ), readmes over 10 KB, theme upgrade notices over 300 characters, and `Requires Plugins` entries that are not directory slugs.
- Directory assets check (plugins with an assets folder): names, lowercase, pixel dimensions matching the name, size limits (banners 4 MB, icons 1 MB, screenshots 10 MB), a 1544×500 banner without its 772×250 partner, `icon.svg` without a PNG/JPG fallback, and a `blueprints/blueprint.json` that Live Preview cannot read. All warnings; the check can be turned off per product.
- Theme review checks: screenshot larger than 1200×900 or not 4:3, theme names using "WordPress", "Theme" or "Twenty", "Wordpress" misspelled in public text, and bundled images or fonts without a readme `== Resources ==` section.
- The release report shows "What's new": the changelog entry and upgrade notice for the version being released.
- Build command per product (e.g. `composer install --no-dev && npm run build`). For folder releases it runs in a login shell on an APFS clone of the folder, and the built copy is what gets inspected and published; the development folder is never modified. The output appears in the report, and a failing build stops the release. ZIP releases are used as they are.
- Folder releases honour `export-ignore` in `.gitattributes` when there is no `.distignore`, like `git archive` and 10up's deploy action.
- GitHub release per product (opt-in): after a verified version release, GitHub tags the released commit (`v1.2.0`, prefix configurable) and publishes the changelog entry with the exact ZIP sent to WordPress.org attached. The tag is created through the GitHub API, so the local repository is never written to; an existing release for the tag is reused, and a failure never affects the WordPress.org release (retry from the report). Uses a separate release token in Settings (Contents: read and write).
- **Bump Version…** in New Release: updates the version everywhere it is written in the development folder (plugin/theme `Version` header, readme `Stable tag`, PHP `…VERSION` constants, `package.json`) and, from notes you type, adds a dated changelog entry. Every changed line is previewed; nothing is written until you click Apply, files changed after the preview are never overwritten, and Windows line endings are kept. `vendor`, `node_modules`, `tests` and build folders are left alone.
- **Restore Older Version…** in Products: re-releases an older version's code as a new, higher version (e.g. the 2.3.0 code as 2.4.1 after a broken 2.4.0), so sites update to it. The version is exported from SVN, the version references are bumped, a changelog entry is added, and the release goes through every check, the review and approval like any other; the build step is skipped because tags already hold built files. The commit message names the restored version, and released tags are never changed.

### Changed
- New native macOS design (from the approved HTML preview):
  - **Sidebar** is a native source list: Overview, Products, New Release, History, Updates, Settings, with badges, svn status and the app version at the bottom.
  - **Overview** leads with what needs you: a summary line, a drop area to start a release, releases waiting for approval, releases going live, recent outcomes and a card per product.
  - **New Release** has four stages (Package → Checks → Review → Publish) instead of nine steps: product, publish kind and mode as cards; a live checklist while preparing; a review with the version change, summary tiles, What's new, problems first with their fixes, the SVN changes beside each file's diff, and what was excluded; a publish confirmation that lists exactly what happens; and a result page with Committed → Verified → Waiting to go live → Live.
  - A prepared release now survives switching sections, and Overview's **Review & Publish** reopens it.
- The cursor follows the macOS convention: buttons, switches, pop-up menus and list rows keep the arrow; only links to web pages show the pointing hand. The app-wide `NSButton` cursor override is gone.
- Commits use their own, longer SVN HTTP timeout (30 minutes by default, adjustable in Settings) while reads keep failing fast after 2 minutes. Large releases no longer hit E175012 while WordPress.org finishes "Committing transaction…".

### Fixed
- With "Require a clean Git tree" on, a folder release whose working copy changed after approval failed with "the folder is not a Git repository" instead of asking for approval again. The re-check now reads the Git state like preparation does.
- readme headers are read like WordPress.org: `*`/`-` around keys and `<>` around values are ignored, and an unknown "header" after a blank line starts the short description.

## [0.1.3] - 2026-11-23

### Changed
- The source repository is now public, and releases and the update feed are published from it (`mahbubur001/releasedock`). The separate `releasedock-releases` repository has been retired; a saved update repository pointing to it is switched over automatically.
- Updates are signed with a new Sparkle EdDSA key. 0.1.0–0.1.2 can't update to 0.1.3 in-app; download it once from GitHub, and later updates install in-app again.
- The sidebar toggle is ReleaseDock's own button and shows a pointing-hand cursor.

## [0.1.2] - 2026-11-22

### Fixed
- GitHub Updates explains update verification accurately (EdDSA signature; Developer ID check only for Developer ID builds).

## [0.1.1] - 2026-11-22

### Added
- Arrow keys move through the Products and Release History lists.

### Changed
- "Use existing working copy" shows the local details immediately and refreshes from the server in the background; repository reads run in parallel.

### Fixed
- Plugin readme files are found regardless of case (e.g. `README.txt`), as on WordPress.org.

## [0.1.0] - 2026-11-22

First public build.

### Added
- Native SwiftUI app: Dashboard, Products, Release Wizard (9 steps), Release History, GitHub Updates, Settings; open ZIPs/folders from Finder or by drag and drop.
- Product management for WordPress.org plugins and themes with validation of slugs, URLs and paths, and detection from a development folder.
- Secure ZIP and folder inspection with automatic exclusion of OS junk, VCS metadata and development artifacts, `.distignore` support and SHA-256.
- Version engine identical to PHP `version_compare()`; header parsing identical to WordPress `get_file_data()`; WordPress.org readme parsing.
- 19 validation checks with severity, file path and suggested fix; per-product configuration.
- Subversion integration via the CLI with secure credential passing, sparse working copies and conservative commit-outcome handling.
- Plugin (trunk + tag, assets) and theme (version directory) release strategies with server-side verification.
- Persisted release state machine with preview fingerprints, approval binding, crash recovery and manifests.
- Dry Run, Assisted and Automatic release modes with an explicit automation gate.
- Keychain storage for SVN passwords and an optional GitHub token.
- GitHub release notifications and Sparkle 2 self-updates (stable and beta channels).
- Structured logging and diagnostics export.
- Release script for Developer ID signing, notarization and appcast generation.
- App icon (rendered by `scripts/generate-icon.swift`) and a full README with screenshots.
- Products → Revert Working Copy… with full file backups.
- Add Product: check out from the SVN server or adopt an existing working copy; name, type, slug, header name, main file and current version are detected automatically.

- `scripts/install-local.sh`: Release build for personal use, installed to /Applications.
- File ↔ directory type changes between versions are handled automatically.

### Fixed
- Working-copy revert could lose binary or newly added files; every changed file is now backed up first and the revert aborts if a backup fails.
- A preview changed after approval could be re-approved against a stale validation report.
- A stale "verified not committed" flag could survive a later uncertain commit.
- Ignored files in the working copy were not treated as local changes.
- `approve` was not serialized with other operations on the same product; stale records can no longer overwrite newer states.
- Crafted ZIP64 offsets could crash inspection through integer overflow.
- Verification failures now lead to Recovery Required instead of leaving a release in Verifying.
