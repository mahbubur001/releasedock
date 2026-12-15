// Sidebar group changes (design-preview/sidebar-groups.html). Each one is a plan, the products whose
// group changes and the new group order, which src-tauri/src/sidebar_groups.rs applies in one go.

export interface GroupState {
  products: { id: string; group?: string }[];
  /** The groups in sidebar order, empty ones included. */
  order: string[];
}
export interface GroupChange { productId: string; group: string | null }
export interface GroupPlan { changes: GroupChange[]; order: string[] }

/** The groups as the sidebar lists them: the saved order, then any group only a product names. */
export function sidebarGroups(s: GroupState): { name: string; ids: string[] }[] {
  const names = [...s.order];
  for (const p of s.products) if (p.group && !names.includes(p.group)) names.push(p.group);
  return names.map((name) => ({ name, ids: s.products.filter((p) => p.group === name).map((p) => p.id) }));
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

/** The state after a plan, for showing it before the app confirms. */
export function applyPlan(s: GroupState, plan: GroupPlan): GroupState {
  const next = new Map(plan.changes.map((c) => [c.productId, c.group]));
  return {
    products: s.products.map((p) => {
      const group = next.has(p.id) ? next.get(p.id) : p.group;
      return group ? { id: p.id, group } : { id: p.id };
    }),
    order: plan.order,
  };
}

/** Puts `after` back the way `before` was. */
export function undoPlan(before: GroupState, after: GroupState): GroupPlan {
  const was = new Map(before.products.map((p) => [p.id, p.group ?? null]));
  const changes = after.products.filter((p) => was.has(p.id) && was.get(p.id) !== (p.group ?? null)).map((p) => ({ productId: p.id, group: was.get(p.id)! }));
  return { changes, order: before.order };
}
