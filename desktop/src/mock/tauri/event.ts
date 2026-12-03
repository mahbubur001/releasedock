// Stand-in for @tauri-apps/api/event: events come from the mock backend (and window.__rdMock.emit).
import { subscribe } from "../backend";

export type UnlistenFn = () => void;
export interface Event<T> { event: string; payload: T; id: number }

export function listen<T>(event: string, handler: (e: Event<T>) => void): Promise<UnlistenFn> {
  return Promise.resolve(subscribe(event, (payload) => handler({ event, payload: payload as T, id: 0 })));
}
