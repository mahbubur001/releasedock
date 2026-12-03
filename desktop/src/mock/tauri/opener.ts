import { record } from "../backend";

export const openUrl = (url: string) => { record("openUrl", url); return Promise.resolve(); };
