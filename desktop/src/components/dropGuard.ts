// Only one screen handles a dropped file at a time: while Add Product is open it takes drops, and the
// Overview and New Release screens leave them alone.
let claimed = false;

export function claimDrops(on: boolean) {
  claimed = on;
}

export function dropsClaimed(): boolean {
  return claimed;
}

/** The sidebar's width in CSS pixels (app.css `.sidebar`). */
const SIDEBAR = 264;

/** Whether a drop happened over the sidebar; Tauri reports physical pixels. */
export function overSidebar(position: { x: number; y: number }): boolean {
  return position.x / (window.devicePixelRatio || 1) < SIDEBAR;
}
