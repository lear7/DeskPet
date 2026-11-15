/** Tauri 调用的统一入口：纯浏览器预览里 Tauri 不存在，统一抛中文错误。 */
import { invoke } from "@tauri-apps/api/core";

export function inTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export const NO_TAURI_MESSAGE = "这个功能需要在桌面程序里使用（浏览器预览里不可用）";

export function toError(e: unknown): Error {
  if (e instanceof Error) return e;
  if (typeof e === "string") return new Error(e);
  if (e && typeof e === "object") {
    const m = (e as { message?: unknown }).message;
    if (typeof m === "string") return new Error(m);
    try {
      return new Error(JSON.stringify(e));
    } catch {
      /* ignore */
    }
  }
  return new Error("未知错误");
}

export async function call<T = void>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!inTauri()) throw new Error(NO_TAURI_MESSAGE);
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw toError(e);
  }
}
