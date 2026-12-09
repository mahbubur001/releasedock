import { test } from "node:test";
import assert from "node:assert/strict";
import { withoutWhitespace } from "./diffWhitespace.ts";

const file = (lines: { kind: "hunk" | "add" | "del" | "ctx" | "note"; old?: number; new?: number; text: string }[]) =>
  ({ path: "x.php", lines, added: lines.filter((l) => l.kind === "add").length, removed: lines.filter((l) => l.kind === "del").length });

test("a line that only changed its spaces becomes an unchanged line", () => {
  const out = withoutWhitespace(file([
    { kind: "del", old: 3, text: "\tif ( $a ) {" },
    { kind: "add", new: 3, text: "    if ($a) {" },
  ]));
  assert.deepEqual(out.lines, [{ kind: "ctx", old: 3, new: 3, text: "    if ($a) {" }]);
  assert.equal(out.added, 0);
  assert.equal(out.removed, 0);
});

test("real changes and their order stay; blank lines added or removed go", () => {
  const out = withoutWhitespace(file([
    { kind: "ctx", old: 1, new: 1, text: "a" },
    { kind: "del", old: 2, text: "old();" },
    { kind: "del", old: 3, text: "  " },
    { kind: "add", new: 2, text: "new();" },
    { kind: "add", new: 3, text: "" },
  ]));
  assert.deepEqual(out.lines.map((l) => [l.kind, l.text]), [["ctx", "a"], ["del", "old();"], ["add", "new();"]]);
  assert.equal(out.added, 1);
  assert.equal(out.removed, 1);
});
