// The product context menu (design-preview/product-context-menu.html), shown by right-clicking a
// product in the sidebar or with the toolbar's ⋯ button, and drawn by ContextMenu.tsx.
import { directoryPage, Product, productTabs } from "../api";
import type { WorkingCopyAction } from "../screens/workingCopyRequests";
import type { MenuSpec } from "./ContextMenu";

export type ProductAction =
  | { kind: "refresh" | "newRelease" | "readmeUpdate" | "restore" | "compare" | "reveal" | "terminal" | "openPage" | "markRead" | "edit" | "remove" }
  | { kind: "workingCopy"; action: WorkingCopyAction }
  | { kind: "copy"; text: string; what: string }
  | { kind: "download"; version: string }
  | { kind: "chooseVersion" }
  | { kind: "group"; group: string | null }
  | { kind: "newGroup" };

export interface ProductMenuState {
  /** undefined while unknown. */
  workingCopyExists?: boolean;
  /** undefined while unknown: Revert stays available and checks for itself. */
  localChanges?: number;
  unread: number;
  /** The server has changes the working copy doesn't have. */
  behind: boolean;
  /** A release of this product is under way: everything that writes is off. */
  releaseActive: boolean;
  /** `std::env::consts::OS`: macos, windows, linux. */
  platform?: string;
  /** Every sidebar group in use, for the Group submenu. */
  groups?: string[];
}

/** Released versions per product, newest first, filled in the background for Download Version. */
const versionCache = new Map<string, string[]>();

/** Reads the released versions in the background, so the next menu lists them. */
export function rememberVersions(productId: string) {
  productTabs.releasedVersions(productId).then((r) => versionCache.set(productId, r.tags.map((t) => t.version)), () => {});
}

export function revealLabel(platform?: string) {
  return platform === "macos" ? "Show in Finder" : platform === "windows" ? "Show in Explorer" : "Show in File Manager";
}

/** "⌥⌘U" on macOS, "Ctrl+Alt+U" elsewhere. */
function keys(platform: string | undefined, key: string, alt = false) {
  return platform === "macos" ? `${alt ? "⌥" : ""}⌘${key}` : `Ctrl+${alt ? "Alt+" : ""}${key}`;
}

const RELEASE_ACTIVE = "A release of this product is in progress";
const NO_COPY = "There is no working copy yet";

/** The menu's items, in the approved order. */
export function productMenuItems(product: Product, s: ProductMenuState, run: (action: ProductAction) => void): MenuSpec[] {
  const busy = s.releaseActive && RELEASE_ACTIVE;
  const noCopy = s.workingCopyExists === false && NO_COPY;
  const wc = (action: WorkingCopyAction) => () => run({ kind: "workingCopy", action });

  const cached = versionCache.get(product.id) ?? [];
  const versions = [...new Set([product.currentVersion, ...cached].filter((v): v is string => !!v))].slice(0, 8);
  const page = directoryPage(product.svnRepositoryURL);

  return [
    { text: "Refresh", icon: "refresh", shortcut: keys(s.platform, "R"), run: () => run({ kind: "refresh" }) },
    s.workingCopyExists === false
      ? { text: "Check Out Working Copy", icon: "update", off: busy, run: wc("update") }
      : { text: "Update Working Copy", icon: "update", note: s.behind ? "Changes waiting" : undefined, shortcut: keys(s.platform, "U", true), off: busy, run: wc("update") },
    { text: "New Release…", icon: "release", shortcut: keys(s.platform, "N"), off: busy, run: () => run({ kind: "newRelease" }) },
    ...(product.type === "plugin" ? [{
      text: "Update Readme & Assets…", icon: "readme",
      off: busy || (!product.currentVersion && "Nothing has been released yet"),
      run: () => run({ kind: "readmeUpdate" }),
    } as MenuSpec] : []),
    { text: "Restore Older Version…", icon: "restore", off: busy || (!product.currentVersion && "Nothing has been released yet"), run: () => run({ kind: "restore" }) },
    "-",
    {
      text: "Download Version",
      icon: "download",
      items: [
        { head: "Save as ZIP" },
        ...versions.map((v): MenuSpec => ({ text: v === product.currentVersion ? `${v} (live)` : v, run: () => run({ kind: "download", version: v }) })),
        ...(versions.length ? ["-" as const] : []),
        { text: "trunk (unreleased)", run: () => run({ kind: "download", version: "trunk" }) },
        { text: "Choose Version…", run: () => run({ kind: "chooseVersion" }) },
      ],
    },
    {
      text: "Working Copy",
      icon: "workingCopy",
      off: noCopy,
      items: [
        { text: "Show Incoming Changes…", icon: "incoming", run: wc("incoming") },
        { text: "Compare with Server", icon: "compare", run: () => run({ kind: "compare" }) },
        "-",
        { text: "Clean Up", icon: "cleanUp", off: busy, run: wc("cleanUp") },
        { text: "Free Up Disk Space", icon: "disk", off: busy, run: wc("vacuum") },
        "-",
        { text: "Revert Local Changes…", icon: "revert", danger: true, off: busy || (s.localChanges === 0 && "There are no local changes"), run: wc("revert") },
        { text: "Fresh Checkout…", icon: "freshCheckout", danger: true, off: busy, run: wc("freshCheckout") },
      ],
    },
    "-",
    { text: revealLabel(s.platform), icon: "folder", shortcut: keys(s.platform, "R", true), off: noCopy, run: () => run({ kind: "reveal" }) },
    { text: "Open in Terminal", icon: "terminal", off: noCopy, run: () => run({ kind: "terminal" }) },
    ...(page ? [{ text: "Open on WordPress.org", icon: "web", run: () => run({ kind: "openPage" }) } as MenuSpec] : []),
    {
      text: "Copy",
      icon: "copy",
      items: [
        { text: "SVN URL", run: () => run({ kind: "copy", text: product.svnRepositoryURL, what: "SVN URL" }) },
        { text: "Slug", run: () => run({ kind: "copy", text: product.slug, what: "Slug" }) },
        { text: "Working Copy Path", run: () => run({ kind: "copy", text: product.workingCopyPath, what: "Working copy path" }) },
      ],
    },
    {
      text: "Group",
      icon: "folder",
      note: product.group,
      items: groupItems(s.groups ?? [], product.group, (group) => run(group === undefined ? { kind: "newGroup" } : { kind: "group", group })),
    },
    "-",
    { text: "Mark Activity as Read", icon: "markRead", off: s.unread === 0 && "Nothing unread", run: () => run({ kind: "markRead" }) },
    { text: "Edit…", icon: "edit", shortcut: keys(s.platform, "I"), run: () => run({ kind: "edit" }) },
    { text: "Remove from ReleaseDock…", icon: "remove", danger: true, off: busy, run: () => run({ kind: "remove" }) },
  ];
}

/** The Group submenu: move to an existing group, a new one (undefined), or out of its group (null). */
function groupItems(groups: string[], current: string | undefined, pick: (group: string | null | undefined) => void, removable = !!current): MenuSpec[] {
  return [
    ...groups.map((g): MenuSpec => ({ text: g === current ? `✓ ${g}` : g, off: g === current && "Already in this group", run: () => pick(g) })),
    ...(groups.length ? ["-" as const] : []),
    { text: "New Group…", run: () => pick(undefined) },
    { text: "Remove from Group", off: !removable && "Not in a group", run: () => pick(null) },
  ];
}

/** Several products selected (⌘-click): the actions that make sense for all of them. */
export function bulkMenuItems(count: number, run: (action: "refreshAll" | "updateAll" | "clear") => void, groups: string[] = [],
  group?: (group: string | null | undefined) => void): MenuSpec[] {
  return [
    ...(group ? [{ text: `New Group with ${count} Products…`, icon: "folder", run: () => group(undefined) } as MenuSpec] : []),
    { text: `Refresh ${count} Products`, icon: "refresh", run: () => run("refreshAll") },
    { text: `Update ${count} Working Copies`, icon: "update", run: () => run("updateAll") },
    ...(group ? [{ text: `Move ${count} Products to Group`, icon: "folder", items: groupItems(groups, undefined, group, true) } as MenuSpec] : []),
    "-",
    { text: "Clear Selection", run: () => run("clear") },
  ];
}
