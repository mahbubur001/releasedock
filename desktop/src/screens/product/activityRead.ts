// Activity counts as read once you've looked (design-preview/unread-commits.html, B).

/** The newest unread commit that Activity showed, to mark read when you leave the tab. Commits that weren't on
 *  screen stay unread; undefined when there's nothing to mark (nothing unread, or the log didn't load). */
export function readOnLeave(unread: readonly number[], shown: readonly number[]): number | undefined {
  const seen = new Set(shown);
  const marked = unread.filter((r) => seen.has(r));
  return marked.length ? Math.max(...marked) : undefined;
}
