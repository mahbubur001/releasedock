import { test } from "node:test";
import assert from "node:assert/strict";
import type { ValidationResult } from "../api.ts";
import { groupChecks } from "./checkGroups.ts";

const SPECIAL = "Special files (devices, FIFOs, sockets) are not allowed";
const fail = (check: string, message: string, extra: Partial<ValidationResult> = {}): ValidationResult => ({
  check, name: check, status: "failed", severity: "error", message, ...extra,
});

test("identical results become one group at the place of the first, with every file", () => {
  const groups = groupChecks([
    fail("sourceIntegrity", "The package contains no publishable files"),
    fail("packageStructure", SPECIAL, { suggestion: "Rebuild the package without this entry.", filePath: "team/a.php" }),
    fail("packageStructure", SPECIAL, { suggestion: "Rebuild the package without this entry.", filePath: "team/b.php" }),
    fail("versionValidity", "No Version header found"),
    fail("packageStructure", SPECIAL, { suggestion: "Rebuild the package without this entry.", filePath: "team/c.php" }),
  ]);
  assert.deepEqual(groups.map((g) => [g.result.check, g.paths]), [
    ["sourceIntegrity", []],
    ["packageStructure", ["team/a.php", "team/b.php", "team/c.php"]],
    ["versionValidity", []],
  ]);
  assert.equal(groups[1].result.message, SPECIAL);
});

test("a different message, suggestion or status keeps its own row", () => {
  const groups = groupChecks([
    fail("packageStructure", SPECIAL, { filePath: "a" }),
    fail("packageStructure", "Symbolic links are not allowed in a release package", { filePath: "b" }),
    fail("packageStructure", SPECIAL, { filePath: "c", suggestion: "Rebuild the package without this entry." }),
    { ...fail("packageStructure", SPECIAL, { filePath: "d" }), status: "warning", severity: "warning" },
  ]);
  assert.equal(groups.length, 4);
});

test("results without a file still merge, and add no path", () => {
  const groups = groupChecks([fail("x", "Same"), fail("x", "Same", { filePath: "f" }), fail("x", "Same")]);
  assert.deepEqual(groups.map((g) => g.paths), [["f"]]);
});
