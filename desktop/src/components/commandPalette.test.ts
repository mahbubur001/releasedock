import { test } from "node:test";
import assert from "node:assert/strict";
import { filterItems } from "./paletteFilter.ts";

const item = (text: string, group = "App") => ({ id: text, text, group, run: () => {} });

test("every typed word must match, and matches at the start come first", () => {
  const items = [item("Show Working Copy in Finder"), item("Update Working Copy"), item("New Release")];
  assert.deepEqual(filterItems(items, "work copy").map((i) => i.text), ["Show Working Copy in Finder", "Update Working Copy"]);
  assert.deepEqual(filterItems(items, "update").map((i) => i.text), ["Update Working Copy"]);
  assert.deepEqual(filterItems(items, "").length, 3);
});

test("the group counts as text", () => {
  assert.deepEqual(filterItems([item("Overview", "News Ticker"), item("Overview", "Team")], "team").map((i) => i.group), ["Team"]);
});
