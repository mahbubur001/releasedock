// Identical check results as one row (design-preview/stopped-checks-actionbar.html): a broken package can fail the
// same check for every file, so results with the same check, status, message and suggestion merge into one group
// at the place of the first, with the files it names. The messages themselves are never changed.

import type { ValidationResult } from "../api";

export interface CheckGroup {
  result: ValidationResult;
  /** The files the merged results name, in their order. */
  paths: string[];
}

export function groupChecks(results: ValidationResult[]): CheckGroup[] {
  const groups: CheckGroup[] = [];
  const byKey = new Map<string, CheckGroup>();
  for (const result of results) {
    const key = JSON.stringify([result.check, result.name, result.status, result.message, result.suggestion ?? null]);
    const group = byKey.get(key);
    if (group) {
      if (result.filePath) group.paths.push(result.filePath);
      continue;
    }
    const created = { result, paths: result.filePath ? [result.filePath] : [] };
    byKey.set(key, created);
    groups.push(created);
  }
  return groups;
}
