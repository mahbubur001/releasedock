// The menu for a right-click on the sidebar outside a product row (design-preview/sidebar-release-target.html).
import type { MenuSpec } from "./ContextMenu";

export type SidebarMenuAction = "addProduct" | "newRelease" | "newGroup" | "sortByName" | "expandGroups" | "collapseGroups" | "refreshAll" | "hideSidebar";

export interface SidebarMenuState {
  platform?: string;
  /** How many groups the sidebar has, and how many of them are closed. */
  groups: number;
  collapsed: number;
  products: number;
  /** The products are already in A–Z order. */
  sorted?: boolean;
  sidebarShortcut: string;
}

const NO_GROUPS = "No groups yet. Choose New Group… or drag a product to the end of the list to make one.";

export function sidebarMenuItems(s: SidebarMenuState, run: (action: SidebarMenuAction) => void): MenuSpec[] {
  const mac = s.platform === "macos";
  const noProducts = s.products === 0 && "Add a plugin or theme first.";
  return [
    { text: "Add Product…", icon: "add", shortcut: mac ? "⇧⌘N" : "Ctrl+Shift+N", run: () => run("addProduct") },
    { text: "New Release…", icon: "release", shortcut: mac ? "⌘N" : "Ctrl+N", off: noProducts, run: () => run("newRelease") },
    { text: "New Group…", icon: "folder", run: () => run("newGroup") },
    "-",
    { text: "Sort Products by Name", icon: "sort", off: s.products < 2 ? "Nothing to sort." : !!s.sorted && "Already sorted by name.", run: () => run("sortByName") },
    { text: "Expand All Groups", icon: "expand", off: s.groups === 0 ? NO_GROUPS : s.collapsed === 0 && "Every group is open.", run: () => run("expandGroups") },
    { text: "Collapse All Groups", icon: "collapse", off: s.groups === 0 ? NO_GROUPS : s.collapsed === s.groups && "Every group is closed.", run: () => run("collapseGroups") },
    "-",
    { text: "Refresh All", icon: "refresh", off: noProducts, run: () => run("refreshAll") },
    { text: "Hide Sidebar", icon: "sidebar", shortcut: s.sidebarShortcut, run: () => run("hideSidebar") },
  ];
}

export type GroupMenuAction = "rename" | "toggle" | "refresh" | "update" | "up" | "down" | "ungroup";

export interface GroupMenuState {
  /** How many products the group has. */
  count: number;
  collapsed: boolean;
  /** Its place among the groups. */
  index: number;
  total: number;
}

/** The menu for a right-click on a group heading. */
export function groupMenuItems(s: GroupMenuState, run: (action: GroupMenuAction) => void): MenuSpec[] {
  const empty = s.count === 0 && "The group is empty.";
  const plural = s.count === 1 ? "" : "s";
  return [
    { text: "Rename Group…", icon: "edit", run: () => run("rename") },
    { text: s.collapsed ? "Expand Group" : "Collapse Group", icon: s.collapsed ? "expand" : "collapse", run: () => run("toggle") },
    "-",
    { text: `Refresh ${s.count} Product${plural}`, icon: "refresh", off: empty, run: () => run("refresh") },
    { text: `Update ${s.count} Working Cop${s.count === 1 ? "y" : "ies"}`, icon: "update", off: empty, run: () => run("update") },
    "-",
    { text: "Move Group Up", off: s.index === 0 && "Already first.", run: () => run("up") },
    { text: "Move Group Down", off: s.index >= s.total - 1 && "Already last.", run: () => run("down") },
    "-",
    { text: s.count ? "Ungroup" : "Remove Group", icon: "remove", run: () => run("ungroup") },
  ];
}
