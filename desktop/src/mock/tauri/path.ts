export const homeDir = () => Promise.resolve("/Users/demo");
export const downloadDir = () => Promise.resolve("/Users/demo/Downloads");
export const join = (...parts: string[]) => Promise.resolve(parts.join("/").replace(/\/+/g, "/"));
