// Stand-in for @tauri-apps/api/core in the browser test mode (vite.mock.config.ts): commands go to the mock backend.
import { call } from "../backend";

export function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  return call(command, args ?? {}) as Promise<T>;
}
