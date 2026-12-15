// Line icons for the product menu, in the 16×16 style of Icons.tsx (design-preview/product-context-menu.html).

const PATHS = {
  refresh: "M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3h-3",
  update: "M8 2.5v7M5 6.5l3 3 3-3M2.5 10.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2",
  // Update's arrow reversed: local work goes up to WordPress.org.
  commit: "M8 9.5v-7M5 5.5l3-3 3 3M2.5 10.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2",
  release: "M14 2 7 9M14 2l-4.5 12L7 9 2 6.5z",
  restore: "M2.5 3v3.5H6M2.9 6.3A5.5 5.5 0 1 1 2.5 9",
  readme: "M4 2h5l3 3v9H4zM9 2v3h3M6 8.5h4M6 11h4",
  download: "M8 2v8M4.5 7l3.5 3.5L11.5 7M3 13.5h10",
  workingCopy: "M2.5 5.5h11v7a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1zM2 2.5h12v3H2zM6.5 8.5h3",
  folder: "M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z",
  terminal: "M3.5 2.5h9a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12V4a1.5 1.5 0 0 1 1.5-1.5zM5 6l2 2-2 2M8.5 10.5H11",
  web: "M6.5 3.5h-3a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-3M9.5 2.5h4v4M13.5 2.5l-6 6",
  copy: "M6.5 5.5h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1zM10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2",
  history: "M8 2.5a5.5 5.5 0 1 1-5.2 3.7M2.5 2.8v3h3M8 5v3.2l2.2 1.4",
  markRead: "M8 2.5a5.5 5.5 0 1 0 0 11a5.5 5.5 0 1 0 0-11M5.5 8l1.8 1.8 3.2-3.6",
  authors: "M8 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM3.5 13.5c.6-2.3 2.4-3.5 4.5-3.5s3.9 1.2 4.5 3.5",
  edit: "M10.5 2.5l3 3-8 8h-3v-3zM9 4l3 3",
  remove: "M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.1a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.6-8.1M6.8 7v4M9.2 7v4",
  incoming: "M8 2v6.5M5.5 6l2.5 2.5L10.5 6M3 11h10M3 13.5h10",
  compare: "M2.5 5.5h10M10 3l2.5 2.5L10 8M13.5 10.5h-10M6 8l-2.5 2.5L6 13",
  cleanUp: "M8 2v3M8 11v3M2 8h3M11 8h3M4 4l1.8 1.8M10.2 10.2 12 12M12 4l-1.8 1.8M5.8 10.2 4 12",
  disk: "M2.5 9.5l1.8-5.2a1 1 0 0 1 .9-.8h5.6a1 1 0 0 1 .9.8l1.8 5.2v2.5a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1zM2.5 9.5h11M11 11.3h.5",
  revert: "M5.5 3.5l-3 3 3 3M2.5 6.5h7a4 4 0 0 1 0 8h-2",
  add: "M8 3v10M3 8h10",
  sort: "M5 2.5v11M2.5 11 5 13.5 7.5 11M9.5 4h4M9.5 8h3M9.5 12h2",
  expand: "M4 6l4 4 4-4",
  collapse: "M6 4l4 4-4 4",
  sidebar: "M3 3h10a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM6 3v10",
  freshCheckout: "M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3h-3M8 5.5v5M5.8 8.3 8 10.5l2.2-2.2",
} as const;

export type MenuIconName = keyof typeof PATHS;

export function MenuIcon({ name }: { name: MenuIconName }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
