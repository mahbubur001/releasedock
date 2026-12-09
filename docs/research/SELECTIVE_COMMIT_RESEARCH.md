# Choosing Which Changes to Commit: Research and Proposal

Date: 2026-12-09. Preview: `design-preview/selective-commit.html`.

The question: with two or three local changes in a working copy, how should a user commit one, some or all of them, by file or by folder?

## 1. Summary

- ReleaseDock already does part of this. **Commit to Trunk…** opens a sheet that lists the changed `trunk/` files, each with a checkbox. What's missing:
  - a visible list of changes that you select from in the Files tab itself;
  - Select All / None, and folder selection;
  - `assets/` changes;
  - a diff while choosing;
  - recent messages;
  - a per-file Revert.
- Every mature client converges on the same shape: **a list of changed files with checkboxes, a select-all control, the diff of the focused file beside the list, and a message box that is never lost**.
- Subversion makes this simpler than Git, because SVN cannot commit part of a file. It also adds traps:
  - **a folder target commits everything below it**;
  - a file inside a new folder needs that folder too;
  - both halves of a move must go together;
  - there is **no undo** after a commit.
- WordPress.org makes it riskier still, because every commit to trunk rebuilds the plugin's zip files. When the Stable tag is `trunk`, a commit is a release.

**Proposal:** turn the Files tab's **Changes** view into the commit view.

- **Selection:**
  - Checkboxes on every change, grouped by `trunk/` and `assets/`.
  - A three-state checkbox on each group and folder, and one on the header for all.
  - Nothing is ticked at first.
- **Actions:**
  - A bar that follows the selection: *Commit 2 Items…* and *Revert 2 Items…*.
  - The commit sheet reviews the selection, keeps your message, and offers recent messages.
- **Commit rules:**
  - The core always commits explicit file paths, never folder targets.
  - It adds the parent folders that are needed.
  - It verifies the result on the server.
- **Out of scope:** tags, part-of-a-file commits and changelists.

## 2. What other clients do

Full sources are in §8.

| Tool | Choosing files | Select all | Folders | Diff while choosing | Messages |
|---|---|---|---|---|---|
| **TortoiseSVN** | Checkbox per change, all ticked; unversioned files only with "Show unversioned files" | Links above the list: All / None / by status | A folder tick is *not* recursive; Shift makes it recursive | Double-click opens a diff | Recent per working copy; templates (`tsvn:logtemplate`); minimum length (`tsvn:logminsize`) |
| **SmartSVN** | Checkbox per change (Space); conflicts listed but blocked | "Select Committable Files" | "Recurse into subdirectories" option | **Differences** toggle docks a diff under the list; reviewers call it its best feature | History, Get from Log, empty-message warning; warns about *forgotten files* |
| **Versions 3** | Checkbox per file ("2 of 3 Changed Files") | not verified | not verified | Compare one or several files | Recent per working copy; **message and selection survive Cancel and a failed commit**; ⌘Return |
| **Cornerstone** | Commit scope = browser selection; *Commit All Changes* is a separate command | Context menu | Not recursive; Option makes it recursive | Arrow beside each file | Show Recent; a cancelled message is reused |
| **SnailSVN** (installed, inspected) | "Changes made (double-click on file for diff)", Space marks; "Show unversioned files" | "Select / deselect all", "N files selected, M files total" | Reviewers: couldn't tick a folder | Double-click / Return | "Recent messages", "Check for empty commit message"; Revert / Delete to Trash |
| **GitHub Desktop** | Checkbox per file, all ticked | **Header checkbox** | Flat list | Always beside the list | Summary + description |
| **Tower** | **Three-state** per file (all / some / none of its changes) | Stage All | n/a | Beside the list | Templates |
| **VS Code** | Staged vs Changes groups | Stage All | Stage a folder | Yes | ↑/↓ cycle previous messages; ⌘/Ctrl+Enter; 50/72 length checks |
| **JetBrains** | Checkbox per file and per chunk; changelists | Ctrl+K | Tree with folders | Yes | Recent messages; checks before commit |

**Patterns that recur:**

1. One list of every change, with a checkbox per item.
2. A select-all control, usually in the header.
3. A diff of the focused item, without leaving the list.
4. Space toggles the focused row; ⌘/Ctrl+Return commits.
5. The message survives Cancel and failure, with recent messages per working copy.
6. Items that can't be committed (conflicts) stay listed, with the reason.
7. Clear feedback afterwards: the revision number and what went in.

**Complaints that recur:**

1. Committing everything by accident, because everything is pre-ticked or "Commit All" sits next to "Commit".
2. Forgetting new files.
3. A folder that quietly includes unrelated changes.
4. Folder ticks that don't visibly tick their children, so users can't tell what's included.
5. A whole commit failing because of one bad item.
6. A lost message.
7. "Select all" selecting files that aren't changes.

## 3. Subversion and WordPress.org rules that shape the design

1. **Atomic:** one commit is one revision. If any item fails (conflict, out of date, missing parent), nothing is committed.
2. **Folders recurse:** `svn commit DIR` commits every change below it (depth `infinity` by default). To commit exactly what was chosen, pass **file paths**, and pass a folder only with `--depth empty` when the folder itself is new or has a property change.
3. **New folders:** a file in a folder that isn't committed yet fails with E200009, unless the folder is in the same commit. The folder has to be added and committed with `--depth empty`. `svn commit` has no `--parents` (SVN-4441 is still open).
4. **Moves:** since SVN 1.8 both halves of a move must be committed together. ReleaseDock records moves only inside a release, so a work-in-progress commit rarely sees one. When it does, both halves are ticked together.
5. **Missing (`!`) and new (`?`)** files need `svn delete` and `svn add` before the commit. ReleaseDock already does this for trunk.
6. **No partial-file commits.** SVN can't commit some lines of a file. TortoiseSVN's "Restore after commit" is a workaround. Shelving (`svn x-shelve`) is experimental and incompatible between versions.
7. **No undo:** fixing a bad commit takes a reverse merge and a new commit. Editing the message needs a server hook WordPress.org doesn't offer (not verified).
8. **WordPress.org:**
   - "You shouldn't commit every small change"; each commit rebuilds the zips.
   - "Don't put anything in SVN that you're not willing … to have deployed."
   - The Stable tag rule: if it is `trunk` or empty, sites get trunk, so a trunk commit is a release.
   - Released tags don't change.

## 4. What ReleaseDock has today

**Commit to Trunk…** (`Files.tsx` `CommitToTrunkSheet`, `pipeline.rs` `commit_to_trunk`):
- It lists the changed `trunk/` files, all ticked, with a message box. The draft survives Cancel within the session.
- The core:
  - refuses commits while a release is staged, when the Stable tag is trunk or not set, for paths outside trunk, and for conflicts;
  - adds new files and deletes missing ones;
  - commits explicit paths and verifies `trunk` on the server.

**Editor commit** (Review sheet): commits one file after checks.

**Delete from WordPress.org…** (new today): deletes one `assets/` file in a single commit, and restores it if the commit fails.

**Gaps found:**
- **Ignored files:** the sheet lists ignored, non-junk files, but the core refuses them ("has no local changes"), and they show the letter `M`.
- **The Stable tag check reads the working copy's `trunk/readme.txt`, including uncommitted edits.** Two consequences:
  - A local edit to `Stable tag: trunk` that is not being committed blocks an unrelated commit.
  - A committed readme whose Stable tag differs from the local one is never checked.
  - The comparison is also case-sensitive in the core but not in the editor.
- **No rollback:** if the commit fails, the files it scheduled for add or delete stay scheduled.
- **No per-file Revert:** Revert All is the only revert, with a backup.
- **Assets:** no commit for `assets/` changes, other than releases through the configured assets folder.
- **Messages:** no message history for work-in-progress commits. Templates exist only for releases.
- **Releases blocked:** any local change left over still blocks New Release and Readme & Assets Update (`WorkingCopyClean`). Partial commits leave the rest in place, and the UI should say so.

## 5. Proposal

### 5.1 Where it lives
The Files tab already has **Changes / All Files**. **Changes** becomes the commit view:

- **Checkboxes:**
  - A checkbox column on every change.
  - A three-state checkbox on the column header (all / none / mixed).
  - Group rows **trunk/** and **assets/**, each with a three-state checkbox.
  - Folders inside a group, also three-state.
- **Default:** nothing is ticked, the opposite of TortoiseSVN and GitHub Desktop. There is no undo and every commit to WordPress.org reaches users, so the user chooses. Select All is one click, and right-clicking a file and choosing **Commit…** ticks just that file.
- **Diff:** the focused row's diff stays in the detail pane, so you review while choosing, like SmartSVN's Differences.
- **Keyboard:** Space toggles the focused row; ⌘A selects all changes.
- **Selection bar:** replaces the working-copy bar while anything is ticked.

  > **2 of 5 changes selected** · Select All · Clear  ……  **Revert 2 Items…** · **Commit 2 Items…** ("items" because a new folder counts as one)

  Commands are named by scope, as in Versions and SVN_CLIENTS_RESEARCH P2 #16.
- **Not selectable, but still listed:**
  - **Conflicts:** "Resolve it first", with **Resolve…**.
  - **`tags/`:** "Released versions don't change."
  - **Ignored files:** "Ignored by SVN".
  - **Themes:** every row is disabled with "Theme changes are released as a new version."

### 5.2 Folders
- **Committed folders:** a tick on a folder ticks every change inside it, and the core receives the **files**, never the folder. That avoids the recursion sweep, and what you see ticked is exactly what is committed.
- **New (unversioned) folders:** treated as one item that shows its file count, for example *new-block/ (4 files)*. It is added with everything inside it. Splitting a new folder is left for later. When a selected file's parent folder is new, the folder is ticked automatically and visibly.

### 5.3 The commit sheet
It reuses and widens Commit to Trunk:

- **Title:** "Commit 3 Files to WordPress.org". Its sections are **trunk/ (2)** and **assets/ (1)**, each listing its files and status.
- **What sites get:**
  - The line "Sites keep getting the Stable tag 1.0.5 until you release a new version."
  - When the selection includes `trunk/readme.txt`, it shows the Stable tag *after* this commit.
- **Message:**
  - **Recent messages** menu, per product: the last 10, saved.
  - The message and selection survive Cancel, a failed commit and switching products. They are cleared when the commit lands.
- **Warnings, each shown only when it applies:**
  - **Left behind:** "2 changes stay local. New Release needs a clean working copy: commit or revert them first."
  - **New files elsewhere:** "trunk/includes/new.php is new and not selected" (SmartSVN-style forgotten-file check).
  - **Assets folder:** an `assets/` file that the product's assets folder would overwrite at the next release (as in Delete).
- **Buttons:** **Cancel** and **Commit 3 Files** (⌘Return).
- **After the commit:**
  - The operation card shows "Committed r3842001: 2 files to trunk, 1 to assets", with **Release as New Version…**.
  - The committed rows leave the list, and the rest stay as they were.

### 5.4 Rules in the core
These replace `commit_to_trunk` with `commit_changes`, keeping its name in the transcript.

1. **Same guards as today:** no staged release, product lock, credentials, conflicts refused.
2. **Paths:** only under `trunk/` or `assets/`, and only files with a committable status (modified, added, deleted, replaced, property change, unversioned, missing). Ignored and unchanged files are refused.
3. **Stable tag:** if any `trunk/` path is selected, the tag is read from the readme sites will see *after* this commit. That is the local `trunk/readme.txt` if it is selected, otherwise the server's current one (`svn cat` of trunk, which is fresher than BASE). The working copy's readme still counts too, so a local `Stable tag: trunk` keeps blocking as before. A selected readme that points the Stable tag at another version is refused as well: that changes what sites get. The comparison ignores case. When the tag is `trunk` or not set, the commit is refused. Commits that touch only `assets/` don't need this check, because assets don't change what sites install.
4. **Before the commit:** missing files are `svn delete`d. New files are `svn add`ed, with new parent folders added `--depth empty`.
5. **Commit:** explicit file targets, through `--targets`. Folders appear only as `--depth empty` targets when they are new.
6. **If the commit fails,** the adds and deletes it scheduled are reverted, so the working copy is as it was. This fixes today's gap.
7. **Afterwards:** check that `trunk` and/or `assets` last changed in the new revision.

### 5.5 Revert Selected
**Revert 2 Items…** backs up the chosen files first, the same backup as Revert All, then reverts only those paths. Like Revert All, new files are removed once they are in the backup. The confirmation lists the files and says "The revert itself can't be undone: the backup is how you get these changes back."

### 5.6 Not planned
- **Part-of-a-file commits:** SVN can't do it, and the workarounds are fragile.
- **Changelists:** client-local, files only, and shared with other SVN tools that would change them. The research already lists them as out of scope.
- **Committing to `tags/`:** use Update Readme & Assets.
- **Amend and undo:** SVN can't do either.

## 6. Plan

1. **Core** (tests first):
   - `commit_changes(product, paths, message)` with the rules in §5.4, keeping `commit_to_trunk` as a wrapper.
   - `revert_files(product, paths)` with a backup.
   - Tests:
     - mixed trunk and assets;
     - a new folder's file;
     - Stable tag read from BASE;
     - a failed commit rolls back adds and deletes;
     - ignored files refused;
     - assets-only commit allowed when the Stable tag is trunk;
     - revert of selected files with a backup.
2. **Tauri:**
   - `commit_changes` and `revert_files` commands.
   - Recent messages stored per product in the app (the Swift app is retired, so nothing else needs to read them).
3. **UI:**
   - Changes view checkboxes (header, group and folder three-state).
   - Selection bar.
   - The widened commit sheet.
   - Revert Selected sheet.
   - Context-menu **Commit…** and **Revert…** on a change.
4. **Docs:** README "Commit to Trunk" section, CHANGELOG.

Estimate: core M, UI M.

## 7. Open questions for review

1. Nothing ticked at first (this proposal) or everything ticked (TortoiseSVN, GitHub Desktop)?
2. Allow `trunk/` and `assets/` in one commit (one revision), or keep them as separate commits?
3. Should new folders be splittable (pick some of their files) in the first version?

## 8. Sources

**SVN clients**
- TortoiseSVN commit dialog: https://tortoisesvn.net/docs/release/TortoiseSVN_en/tsvn-dug-commit.html
- TortoiseSVN changelists: https://tortoisesvn.net/docs/release/TortoiseSVN_en/tsvn-dug-changelists.html
- TortoiseSVN project properties: https://tortoisesvn.net/docs/release/TortoiseSVN_en/tsvn-dug-propertypage.html
- SmartSVN Commit: https://docs.syntevo.com/SmartSVN/Latest/Manual/Commit
- SmartSVN Change Sets: https://docs.syntevo.com/SmartSVN/Latest/Manual/Change-Sets
- Versions release notes: https://www.versionsapp.com/releaseNotes
- Cornerstone commit view: https://cornerstone.assembla.com/cornerstone/helpbook/pages/working/commit-view.html
- SnailSVN: https://langui.net/snailsvn/ and the installed SnailSVN Lite 1.15.20 bundle (`CommitWindowController.nib`, `Localizable.strings`, `Defaults.plist`), inspected read-only.

**Git clients**
- GitHub Desktop: https://docs.github.com/en/desktop/making-changes-in-a-branch/committing-and-reviewing-changes-to-your-project-in-github-desktop
- Tower: https://www.git-tower.com/help/mac/working-copy/stage-changes
- VS Code: https://code.visualstudio.com/docs/sourcecontrol/staging-commits
- JetBrains: https://www.jetbrains.com/help/idea/commit-and-push-changes.html

**Design guidance**
- Apple HIG, toggles (mixed state): https://developer.apple.com/design/human-interface-guidelines/toggles
- W3C APG checkbox pattern: https://www.w3.org/WAI/ARIA/apg/patterns/checkbox/

**Subversion and WordPress.org**
- SVN Book, commit: https://svnbook.red-bean.com/en/1.8/svn.ref.svn.c.commit.html
- SVN Book, depth: https://svnbook.red-bean.com/en/1.8/svn.advanced.sparsedirs.html
- SVN Book, changelists: https://svnbook.red-bean.com/en/1.8/svn.advanced.changelists.html
- SVN-4441 (`--parents` for commit): https://issues.apache.org/jira/browse/SVN-4441
- SVN 1.14 release notes (shelving): https://subversion.apache.org/docs/release-notes/1.14.html
- WordPress.org, how to use Subversion: https://developer.wordpress.org/plugins/wordpress-org/how-to-use-subversion/

**ReleaseDock's own research**
- `docs/research/SVN_CLIENTS_RESEARCH.md` (Versions and SmartSVN commit sheets; P1 #7, #9; P2 #16; P3 #24)
- `docs/research/WORDPRESS_SVN_RESEARCH.md` (Stable tag behaviour)
