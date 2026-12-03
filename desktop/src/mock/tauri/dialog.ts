import { record } from "../backend";

export const open = (options?: unknown) => { record("dialog:open", options); return Promise.resolve(null); };
export const save = (options?: unknown) => { record("dialog:save", options); return Promise.resolve("/Users/demo/Downloads/demo.zip"); };
