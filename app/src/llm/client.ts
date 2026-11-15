import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { call, inTauri, NO_TAURI_MESSAGE, toError } from "./bridge";
import {
  DEFAULT_CHATBOX_DIR,
  LLM_EVENT_DELTA,
  LLM_EVENT_DONE,
  LLM_EVENT_ERROR,
  type ChatboxImportResult,
  type ChatMessage,
  type LlmDeltaPayload,
  type LlmDonePayload,
  type LlmErrorPayload,
  type LlmProvider,
} from "./types";

export class ChatAbortError extends Error {
  constructor() {
    super("已取消");
    this.name = "AbortError";
  }
}

export function isAbortError(e: unknown): boolean {
  return e instanceof ChatAbortError || (e as { name?: string } | null)?.name === "AbortError";
}

export interface StreamChatOptions {
  providerId?: string;
  /** delta：本次增量；full：到目前为止的完整文本 */
  onDelta?: (delta: string, full: string) => void;
  /** 触发后向 Rust 发 chat_cancel，并以 AbortError reject */
  signal?: AbortSignal;
}

let reqSeq = 0;
function newRequestId(): string {
  reqSeq += 1;
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2);
  return `req-${Date.now().toString(36)}-${reqSeq}-${rand}`;
}

/** 流式对话，返回完整回复文本。 */
export function streamChat(messages: ChatMessage[], options: StreamChatOptions = {}): Promise<string> {
  const { providerId, onDelta, signal } = options;
  if (!inTauri()) return Promise.reject(new Error(NO_TAURI_MESSAGE));
  if (signal?.aborted) return Promise.reject(new ChatAbortError());

  const requestId = newRequestId();

  return new Promise<string>((resolve, reject) => {
    let settled = false;
    let full = "";
    let unlistens: UnlistenFn[] = [];

    const cleanup = () => {
      const list = unlistens;
      unlistens = [];
      for (const un of list) {
        try {
          un();
        } catch {
          /* ignore */
        }
      }
      signal?.removeEventListener("abort", onAbort);
    };
    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };
    const cancelRemote = () => {
      void call("chat_cancel", { requestId }).catch(() => {});
    };
    function onAbort() {
      cancelRemote();
      settle(() => reject(new ChatAbortError()));
    }

    void (async () => {
      try {
        const subs = await Promise.all([
          listen<LlmDeltaPayload>(LLM_EVENT_DELTA, (ev) => {
            if (settled || ev.payload.requestId !== requestId) return;
            full += ev.payload.delta;
            try {
              onDelta?.(ev.payload.delta, full);
            } catch (e) {
              console.error("onDelta 回调出错", e);
            }
          }),
          listen<LlmDonePayload>(LLM_EVENT_DONE, (ev) => {
            if (ev.payload.requestId !== requestId) return;
            settle(() => resolve(typeof ev.payload.text === "string" ? ev.payload.text : full));
          }),
          listen<LlmErrorPayload>(LLM_EVENT_ERROR, (ev) => {
            if (ev.payload.requestId !== requestId) return;
            settle(() => reject(new Error(ev.payload.message || "大模型请求失败")));
          }),
        ]);
        unlistens = subs;
        if (settled) {
          cleanup();
          return;
        }
        if (signal) {
          if (signal.aborted) {
            onAbort();
            return;
          }
          signal.addEventListener("abort", onAbort, { once: true });
        }
        await call("chat_stream", { requestId, messages, providerId });
      } catch (e) {
        settle(() => reject(toError(e)));
      }
    })();
  });
}

export function testProvider(provider: LlmProvider): Promise<string> {
  return call<string>("llm_test", { provider });
}

export function listModels(provider: LlmProvider): Promise<string[]> {
  return call<string[]>("llm_list_models", { provider });
}

export function transcribeWav(wavBase64: string): Promise<string> {
  return call<string>("stt_transcribe", { wavBase64 });
}

/** 返回 base64 的 mp3 */
export function synthesizeSpeech(text: string): Promise<string> {
  return call<string>("tts_synthesize", { text });
}

export function importChatbox(dir: string = DEFAULT_CHATBOX_DIR): Promise<ChatboxImportResult> {
  return call<ChatboxImportResult>("import_chatbox_config", { dir });
}

export function loadHistory(): Promise<ChatMessage[]> {
  return call<ChatMessage[]>("load_chat_history");
}

export function saveHistory(messages: ChatMessage[]): Promise<void> {
  return call("save_chat_history", { messages });
}

export function clearHistory(): Promise<void> {
  return call("clear_chat_history");
}
