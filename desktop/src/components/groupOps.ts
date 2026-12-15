// Sidebar group and order changes (design-preview/sidebar-groups.html, sidebar-reorder.html). Each one
// is a plan, the products whose group changes, the new group order and maybe a new product order,
// which src-tauri/src/sidebar_groups.rs applies in one go.

export interface GroupState {
  products: { id: string; group?: string }[];
  /** The groups in sidebar order, empty ones included. */
  order: string[];
  /** The products in the order you dragged them into. */
  productOrder: string[];
}
export interface GroupChange { productId: string; group: string | null }
export interface GroupPlan { changes: GroupChange[]; order: string[]; productOrder?: string[] }

/** Every product id in sidebar order: the saved order, then products it doesn't have yet. */
export function orderedIds(s: GroupState): string[] {
  const ids = s.products.map((p) => p.id);
  return [...s.productOrder.filter((id) => ids.includes(id)), ...ids.filter((id) => !s.productOrder.includes(id))];
}

/** The groups as the sidebar lists them: the saved order, then any group only a product names. */
export function sidebarGroups(s: GroupState): { name: string; ids: string[] }[] {
  const names = [...s.order];
  for (const p of s.products) if (p.group && !names.includes(p.group)) names.push(p.group);
  const groupOf = new Map(s.products.map((p) => [p.id, p.group]));
  const ids = orderedIds(s);
  return names.map((name) => ({ name, ids: ids.filter((id) => groupOf.get(id) === name) }));
}

/** The app's rules for a group name (product_menu.rs `group_name`), or null when it's fine. */
export function groupProblem(name: string): string | null {
  const n = name.trim();
  if (!n) return "A group needs a name.";
  if ([...n].length > 40) return "Keep the group name under 40 characters.";
  if (/[\n\r]/.test(n)) return "A group name is one line.";
  return null;
}

const changesFor = (s: GroupState, ids: string[], group: string | null): GroupChange[] =>
  s.products.filter((p) => ids.includes(p.id) && (p.group ?? null) !== group).map((p) => ({ productId: p.id, group }));

const withGroup = (order: string[], group: string | null) => (group && !order.includes(group) ? [...order, group] : order);

/** Products into a group, or out of their group (null). A group a move empties stays. */
export function moveTo(s: GroupState, ids: string[], group: string | null): GroupPlan {
  return { changes: changesFor(s, ids, group), order: withGroup(sidebarGroups(s).map((g) => g.name), group) };
}

/** A new group at the end, "New Group" or the next free "New Group N", with these products in it. */
export function newGroup(s: GroupState, ids: string[], base = "New Group"): GroupPlan & { name: string } {
  const taken = sidebarGroups(s).map((g) => g.name);
  let name = base;
  for (let n = 2; taken.includes(name); n++) name = `${base} ${n}`;
  return { name, changes: changesFor(s, ids, name), order: [...taken, name] };
}

/** Renames a group in its place; a name another group has merges this one into it. */
export function rename(s: GroupState, from: string, to: string): GroupPlan & { merged: boolean } {
  const name = to.trim();
  const order = sidebarGroups(s).map((g) => g.name);
  const merged = name !== from && order.includes(name);
  const ids = s.products.filter((p) => p.group === from).map((p) => p.id);
  return { merged, changes: changesFor(s, ids, name), order: merged ? order.filter((g) => g !== from) : order.map((g) => (g === from ? name : g)) };
}

/** Takes every product out of the group and removes it. */
export function ungroup(s: GroupState, name: string): GroupPlan {
  const ids = s.products.filter((p) => p.group === name).map((p) => p.id);
  return { changes: changesFor(s, ids, null), order: sidebarGroups(s).map((g) => g.name).filter((g) => g !== name) };
}

/** Moves a group one place up (-1) or down (1). */
export function moveGroup(s: GroupState, name: string, by: -1 | 1): GroupPlan {
  const order = sidebarGroups(s).map((g) => g.name);
  const i = order.indexOf(name), j = i + by;
  if (i < 0 || j < 0 || j >= order.length) return { changes: [], order };
  [order[i], order[j]] = [order[j], order[i]];
  return { changes: [], order };
}

/** Products dropped before or after another one: they take its group and that spot, in their own order. */
export function placeAt(s: GroupState, ids: string[], target: string, side: "before" | "after"): GroupPlan {
  const group = s.products.find((p) => p.id === target)?.group ?? null;
  const all = orderedIds(s);
  const moving = all.filter((id) => ids.includes(id));
  const rest = all.filter((id) => !ids.includes(id));
  const at = rest.indexOf(target) + (side === "after" ? 1 : 0);
  return { changes: changesFor(s, moving, group), order: withGroup(sidebarGroups(s).map((g) => g.name), group), productOrder: [...rest.slice(0, at), ...moving, ...rest.slice(at)] };
}

const byName = (s: GroupState, names: Map<string, string>) =>
  orderedIds(s).slice().sort((a, b) => (names.get(a) ?? "").localeCompare(names.get(b) ?? "", undefined, { sensitivity: "base" }));

/** Sort Products by Name: back to A–Z. */
export function sortByName(s: GroupState, names: Map<string, string>): GroupPlan {
  return { changes: [], order: sidebarGroups(s).map((g) => g.name), productOrder: byName(s, names) };
}

export function isSortedByName(s: GroupState, names: Map<string, string>): boolean {
  return orderedIds(s).join("\n") === byName(s, names).join("\n");
}

/** The state after a plan, for showing it before the app confirms. */
export function applyPlan(s: GroupState, plan: GroupPlan): GroupState {
  const next = new Map(plan.changes.map((c) => [c.productId, c.group]));
  return {
    products: s.products.map((p) => {
      const group = next.has(p.id) ? next.get(p.id) : p.group;
      return group ? { id: p.id, group } : { id: p.id };
    }),
    order: plan.order,
    productOrder: plan.productOrder ?? s.productOrder,
  };
}

/** Puts `after` back the way `before` was. */
export function undoPlan(before: GroupState, after: GroupState): GroupPlan {
  const was = new Map(before.products.map((p) => [p.id, p.group ?? null]));
  const changes = after.products.filter((p) => was.has(p.id) && was.get(p.id) !== (p.group ?? null)).map((p) => ({ productId: p.id, group: was.get(p.id)! }));
  return { changes, order: before.order, productOrder: before.productOrder };
}
