import { test } from "node:test";
import assert from "node:assert/strict";
import { clampPane, resizeColumn } from "./resizeMath.ts";

test("detail pane keeps its minimum and leaves the list room", () => {
  assert.equal(clampPane(500, 1200), 500);
  assert.equal(clampPane(100, 1200), 280);
  assert.equal(clampPane(1000, 1200), 840);
  assert.equal(clampPane(500, 500), 280);
});

test("dragging a column changes only that column, down to a minimum", () => {
  assert.deepEqual(resizeColumn([200, 80, 80], 1, 30.4), [200, 110, 80]);
  assert.deepEqual(resizeColumn([200, 80, 80], 0, -400), [48, 80, 80]);
});
