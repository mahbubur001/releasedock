import { test } from "node:test";
import assert from "node:assert/strict";
import { applyPlan, groupProblem, moveGroup, moveTo, newGroup, rename, sidebarGroups, undoPlan, ungroup, type GroupState } from "./groupOps.ts";

const state = (): GroupState => ({
  products: [{ id: "a", group: "Clients" }, { id: "b", group: "Clients" }, { id: "c" }, { id: "d", group: "Woo" }],
  order: ["Clients", "Woo", "Empty"],
});

test("the sidebar lists groups in the saved order, empty ones included, then any a product names", () => {
  const s = { ...state(), order: ["Woo"] };
  assert.deepEqual(sidebarGroups(s).map((g) => [g.name, g.ids]), [["Woo", ["d"]], ["Clients", ["a", "b"]]]);
  assert.deepEqual(sidebarGroups(state()).map((g) => g.name), ["Clients", "Woo", "Empty"]);
});

test("moving into a group changes only the products that move", () => {
  const plan = moveTo(state(), ["a", "c"], "Woo");
  assert.deepEqual(plan.changes, [{ productId: "a", group: "Woo" }, { productId: "c", group: "Woo" }]);
  assert.deepEqual(plan.order, ["Clients", "Woo", "Empty"]);
  // Clients keeps b; a group emptied by a move stays.
  assert.deepEqual(moveTo(state(), ["d"], null).order, ["Clients", "Woo", "Empty"]);
  assert.deepEqual(moveTo(state(), ["d"], null).changes, [{ productId: "d", group: null }]);
});

test("a new group gets a free name, goes last and takes the products", () => {
  const plan = newGroup({ ...state(), order: [...state().order, "New Group"] }, ["c"]);
  assert.equal(plan.name, "New Group 2");
  assert.deepEqual(plan.order, ["Clients", "Woo", "Empty", "New Group", "New Group 2"]);
  assert.deepEqual(plan.changes, [{ productId: "c", group: "New Group 2" }]);
  assert.deepEqual(newGroup(state(), []).changes, []);
});

test("rename keeps the place; an existing name merges the two groups", () => {
  const r = rename(state(), "Clients", "  Agency ");
  assert.equal(r.merged, false);
  assert.deepEqual(r.order, ["Agency", "Woo", "Empty"]);
  assert.deepEqual(r.changes, [{ productId: "a", group: "Agency" }, { productId: "b", group: "Agency" }]);
  const m = rename(state(), "Clients", "Woo");
  assert.equal(m.merged, true);
  assert.deepEqual(m.order, ["Woo", "Empty"]);
  assert.deepEqual(m.changes.map((c) => c.group), ["Woo", "Woo"]);
});

test("names follow the same rules as the app", () => {
  assert.equal(groupProblem(" "), "A group needs a name.");
  assert.equal(groupProblem("x".repeat(41)), "Keep the group name under 40 characters.");
  assert.equal(groupProblem("x".repeat(40)), null);
  assert.equal(groupProblem("two\nlines"), "A group name is one line.");
});

test("ungroup takes the products out and removes the group", () => {
  const plan = ungroup(state(), "Clients");
  assert.deepEqual(plan.changes, [{ productId: "a", group: null }, { productId: "b", group: null }]);
  assert.deepEqual(plan.order, ["Woo", "Empty"]);
  assert.deepEqual(ungroup(state(), "Empty"), { changes: [], order: ["Clients", "Woo"] });
});

test("groups move up and down, not past the ends", () => {
  assert.deepEqual(moveGroup(state(), "Woo", -1).order, ["Woo", "Clients", "Empty"]);
  assert.deepEqual(moveGroup(state(), "Woo", 1).order, ["Clients", "Empty", "Woo"]);
  assert.deepEqual(moveGroup(state(), "Clients", -1).order, ["Clients", "Woo", "Empty"]);
});

test("undo puts every product and the order back", () => {
  const before = state();
  const after = applyPlan(before, rename(before, "Clients", "Woo"));
  assert.deepEqual(after.products.map((p) => p.group ?? null), ["Woo", "Woo", null, "Woo"]);
  const undo = undoPlan(before, after);
  assert.deepEqual(undo.changes, [{ productId: "a", group: "Clients" }, { productId: "b", group: "Clients" }]);
  assert.deepEqual(applyPlan(after, undo), before);
});
