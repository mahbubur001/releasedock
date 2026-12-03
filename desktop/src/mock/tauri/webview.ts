// Drag and drop doesn't happen in the browser test mode.
export function getCurrentWebview() {
  return { onDragDropEvent: () => Promise.resolve(() => {}) };
}
