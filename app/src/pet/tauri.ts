import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

/** 普通浏览器预览里没有 Tauri，所有调用都要容错。 */
export const isTauri =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export async function tInvoke(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<void> {
  if (!isTauri) return;
  try {
    await invoke(cmd, args);
  } catch (err) {
    console.warn(`invoke ${cmd}`, err);
  }
}

export async function tListen<T>(
  event: string,
  handler: (payload: T) => void,
): Promise<void> {
  if (!isTauri) return;
  try {
    await listen<T>(event, (ev) => handler(ev.payload));
  } catch (err) {
    console.warn(`listen ${event}`, err);
  }
}
