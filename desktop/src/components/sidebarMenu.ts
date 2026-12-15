// The menu for a right-click on the sidebar outside a product row (design-preview/sidebar-release-target.html).
import type { MenuSpec } from "./ContextMenu";

export type SidebarMenuAction = "addProduct" | "newRelease" | "expandGroups" | "collapseGroups" | "refreshAll" | "hideSidebar";

export interface SidebarMenuState {
  platform?: string;
  /** How many groups the sidebar has, and how many of them are closed. */
  groups: number;
  collapsed: number;
  products: number;
  sidebarShortcut: string;
}

const NO_GROUPS = "No groups yet. Right-click a product and choose Move to Group to make one.";

export function sidebarMenuItems(s: SidebarMenuState, run: (action: SidebarMenuAction) => void): MenuSpec[] {
  const mac = s.platform === "macos";
  const noProducts = s.products === 0 && "Add a plugin or theme first.";
  return [
    { text: "Add Product…", icon: "add", shortcut: mac ? "⇧⌘N" : "Ctrl+Shift+N", run: () => run("addProduct") },
    { text: "New Release…", icon: "release", shortcut: mac ? "⌘N" : "Ctrl+N", off: noProducts, run: () => run("newRelease") },
    "-",
    { text: "Expand All Groups", icon: "expand", off: s.groups === 0 ? NO_GROUPS : s.collapsed === 0 && "Every group is open.", run: () => run("expandGroups") },
    { text: "Collapse All Groups", icon: "collapse", off: s.groups === 0 ? NO_GROUPS : s.collapsed === s.groups && "Every group is closed.", run: () => run("collapseGroups") },
    "-",
    { text: "Refresh All", icon: "refresh", off: noProducts, run: () => run("refreshAll") },
    { text: "Hide Sidebar", icon: "sidebar", shortcut: s.sidebarShortcut, run: () => run("hideSidebar") },
  ];
}
