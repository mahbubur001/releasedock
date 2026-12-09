export interface PaletteItem { id: string; text: string; group: string; shortcut?: string; off?: string | false; run: () => void }

/** Items whose text has every typed word; ones that start with the query come first. */
export function filterItems(items: PaletteItem[], query: string): PaletteItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  const q = query.trim().toLowerCase();
  return items
    .filter((i) => words.every((w) => `${i.text} ${i.group}`.toLowerCase().includes(w)))
    .sort((a, b) => Number(!a.text.toLowerCase().startsWith(q)) - Number(!b.text.toLowerCase().startsWith(q)));
}
