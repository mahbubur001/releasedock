// Working-copy actions asked for from the product menu. The menu opens the product, and the
// Working Copy section (or Files tab) takes the request once it has read the working copy, so
// the action runs with the same confirmations, messages and conflict handling as its buttons.

export type WorkingCopyAction = "update" | "revert" | "cleanUp" | "vacuum" | "incoming" | "freshCheckout";

let pending: { productId: string; action: WorkingCopyAction; at: number } | undefined;

/** A request the screen couldn't take soon (the working copy couldn't be read) is dropped, so it never runs by surprise later. */
const EXPIRES_MS = 60_000;

export function requestWorkingCopyAction(productId: string, action: WorkingCopyAction) {
  pending = { productId, action, at: Date.now() };
  window.dispatchEvent(new Event("rd-working-copy-request"));
}

export function takeWorkingCopyAction(productId: string): WorkingCopyAction | undefined {
  if (pending && Date.now() - pending.at > EXPIRES_MS) pending = undefined;
  if (pending?.productId !== productId) return undefined;
  const { action } = pending;
  pending = undefined;
  return action;
}

/** What the system calls the place deleted files go. */
export function trashName(): string {
  return navigator.userAgent.includes("Windows") ? "Recycle Bin" : "Trash";
}
