import { test } from "node:test";
import assert from "node:assert/strict";
import { sidebarMenuItems, type SidebarMenuAction } from "./sidebarMenu.ts";

const texts = (items: ReturnType<typeof sidebarMenuItems>) => items.map((i) => (typeof i === "string" ? i : "text" in i ? i.text : i.head));
const find = (items: ReturnType<typeof sidebarMenuItems>, text: string) => {
  const item = items.find((i) => typeof i !== "string" && "text" in i && i.text === text);
  assert.ok(item && typeof item !== "string" && "text" in item, `no item ${text}`);
  return item;
};

test("the menu has the preview's items, in order", () => {
  const items = sidebarMenuItems({ platform: "macos", groups: 0, collapsed: 0, products: 3, sidebarShortcut: "⌃⌘S" }, () => {});
  assert.deepEqual(texts(items), ["Add Product…", "New Release…", "-", "Expand All Groups", "Collapse All Groups", "-", "Refresh All", "Hide Sidebar"]);
  assert.equal(find(items, "Add Product…").shortcut, "⇧⌘N");
  assert.equal(find(items, "New Release…").shortcut, "⌘N");
  assert.equal(find(items, "Hide Sidebar").shortcut, "⌃⌘S");
  assert.ok(!find(items, "Add Product…").off);
});

test("other platforms show Ctrl shortcuts", () => {
  const items = sidebarMenuItems({ platform: "windows", groups: 0, collapsed: 0, products: 1, sidebarShortcut: "Ctrl+Alt+S" }, () => {});
  assert.equal(find(items, "Add Product…").shortcut, "Ctrl+Shift+N");
  assert.equal(find(items, "New Release…").shortcut, "Ctrl+N");
});

test("group items are off with a reason when there are no groups, or nothing to change", () => {
  const none = sidebarMenuItems({ platform: "macos", groups: 0, collapsed: 0, products: 3, sidebarShortcut: "" }, () => {});
  assert.match(String(find(none, "Expand All Groups").off), /No groups yet/);
  assert.match(String(find(none, "Collapse All Groups").off), /No groups yet/);
  const open = sidebarMenuItems({ platform: "macos", groups: 2, collapsed: 0, products: 3, sidebarShortcut: "" }, () => {});
  assert.ok(find(open, "Expand All Groups").off);
  assert.ok(!find(open, "Collapse All Groups").off);
  const closed = sidebarMenuItems({ platform: "macos", groups: 2, collapsed: 2, products: 3, sidebarShortcut: "" }, () => {});
  assert.ok(!find(closed, "Expand All Groups").off);
  assert.ok(find(closed, "Collapse All Groups").off);
});

test("New Release and Refresh All need a product", () => {
  const items = sidebarMenuItems({ platform: "macos", groups: 0, collapsed: 0, products: 0, sidebarShortcut: "" }, () => {});
  assert.ok(find(items, "New Release…").off);
  assert.ok(find(items, "Refresh All").off);
});

test("each item runs its action", () => {
  const ran: SidebarMenuAction[] = [];
  const items = sidebarMenuItems({ platform: "macos", groups: 1, collapsed: 1, products: 1, sidebarShortcut: "" }, (a) => ran.push(a));
  for (const text of ["Add Product…", "New Release…", "Expand All Groups", "Refresh All", "Hide Sidebar"]) find(items, text).run?.();
  assert.deepEqual(ran, ["addProduct", "newRelease", "expandGroups", "refreshAll", "hideSidebar"]);
});
