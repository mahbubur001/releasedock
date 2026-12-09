export const PANE_MIN = 280, LIST_MIN = 360, COLUMN_MIN = 48;

/** Detail pane width for a split `total` wide: never under PANE_MIN, and the list keeps LIST_MIN. */
export function clampPane(width: number, total: number) {
  return Math.round(Math.max(PANE_MIN, Math.min(width, total - LIST_MIN)));
}

/** Column widths after dragging column `index` by `dx` pixels. Only that column changes. */
export function resizeColumn(widths: number[], index: number, dx: number) {
  return widths.map((w, i) => (i === index ? Math.max(COLUMN_MIN, Math.round(w + dx)) : w));
}
