import { record } from "../backend";

export const writeText = (text: string) => { record("clipboard", text); return Promise.resolve(); };
