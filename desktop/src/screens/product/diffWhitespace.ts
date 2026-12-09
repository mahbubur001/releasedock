import type { DiffFile, DiffLine } from "./DiffView";

/** Hides changes that only touch whitespace: a removed and an added line that match without spaces become one
 *  unchanged line, and added or removed blank lines go. */
export function withoutWhitespace(file: DiffFile): DiffFile {
  const squash = (t: string) => t.replace(/\s+/g, "");
  const lines: DiffLine[] = [];
  for (let i = 0; i < file.lines.length;) {
    const l = file.lines[i];
    if (l.kind !== "del" && l.kind !== "add") { lines.push(l); i++; continue; }
    const dels: DiffLine[] = [], adds: DiffLine[] = [];
    while (i < file.lines.length && file.lines[i].kind === "del") dels.push(file.lines[i++]);
    while (i < file.lines.length && file.lines[i].kind === "add") adds.push(file.lines[i++]);
    const matched = new Map<number, DiffLine>();
    const keptDels = dels.filter((d) => {
      if (!squash(d.text)) return false;
      const j = adds.findIndex((a, k) => !matched.has(k) && squash(a.text) === squash(d.text));
      if (j < 0) return true;
      matched.set(j, d);
      return false;
    });
    lines.push(...keptDels);
    adds.forEach((a, k) => {
      const d = matched.get(k);
      if (d) lines.push({ kind: "ctx", old: d.old, new: a.new, text: a.text });
      else if (squash(a.text)) lines.push(a);
    });
  }
  return { ...file, lines, added: lines.filter((l) => l.kind === "add").length, removed: lines.filter((l) => l.kind === "del").length };
}
