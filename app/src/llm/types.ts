/**
 * 前端 ⇄ Rust 的大模型接口契约。字段名与 Rust `llm.rs` 的 serde(camelCase) 一一对应。
 * 供应商结构沿用 ChatBox：{ id, name, apiType, apiBaseUrl, apiKey, model, modelOptions }。
 */

export type ApiType = "openai" | "anthropic";

export interface LlmProvider {
  id: string;
  name: string;
  apiType: ApiType;
  /** 例：https://api.openai.com/v1；会自动补全 /chat/completions 或 /v1/messages */
  apiBaseUrl: string;
  /** 读取时为掩码（前 6 位 + "****"）；保存时掩码值表示「保持原值」，空串表示清空 */
  apiKey: string;
  model: string;
  modelOptions: string[];
}

export type SttMode = "provider" | "off";
export type TtsMode = "system" | "provider";

export interface LlmConfig {
  providers: LlmProvider[];
  activeProviderId: string;
  /** 宠物名字，用于系统提示词 */
  petName: string;
  /** 额外的人设 / 系统提示词，拼在内置提示词后面 */
  systemPrompt: string;
  /** 儿童模式：短句、安全过滤 */
  kidSafe: boolean;
  /** 保留的历史消息条数（user+assistant 各算一条） */
  maxHistory: number;
  temperature: number;
  maxTokens: number;
  /** "" | "low" | "medium" | "high"；仅 OpenAI 协议下作为 reasoning_effort 发送 */
  reasoningLevel: string;
  proxy: string;
  proxyEnabled: boolean;
  stt: {
    mode: SttMode;
    /** 空串 = 用 activeProviderId */
    providerId: string;
    model: string;
    language: string;
  };
  tts: {
    mode: TtsMode;
    /** 空串 = 用 activeProviderId */
    providerId: string;
    model: string;
    voice: string;
  };
}

export const DEFAULT_LLM_CONFIG: LlmConfig = {
  providers: [],
  activeProviderId: "",
  petName: "小豆",
  systemPrompt: "",
  kidSafe: true,
  maxHistory: 20,
  temperature: 0.8,
  maxTokens: 400,
  reasoningLevel: "",
  proxy: "",
  proxyEnabled: false,
  stt: { mode: "provider", providerId: "", model: "whisper-1", language: "zh" },
  tts: { mode: "system", providerId: "", model: "gpt-4o-mini-tts", voice: "alloy" },
};

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** Rust → 前端事件名与载荷 */
export const LLM_EVENT_DELTA = "llm://delta";
export const LLM_EVENT_DONE = "llm://done";
export const LLM_EVENT_ERROR = "llm://error";

export interface LlmDeltaPayload {
  requestId: string;
  delta: string;
}
export interface LlmDonePayload {
  requestId: string;
  text: string;
}
export interface LlmErrorPayload {
  requestId: string;
  message: string;
}

export interface ChatboxImportResult {
  imported: number;
  activeProviderId: string;
}

/**
 * Tauri 命令（invoke 名 → 参数 → 返回）：
 * - load_llm_config () -> LlmConfig（apiKey 已掩码）
 * - save_llm_config { config: LlmConfig } -> void（广播 "llm-config-changed"）
 * - chat_stream { requestId, messages: ChatMessage[], providerId?: string } -> void
 *     立即返回；随后发 llm://delta*、最后 llm://done 或 llm://error
 * - chat_cancel { requestId } -> void
 * - llm_test { provider: LlmProvider } -> string（模型的简短回复；provider.apiKey 若是掩码则用已存的）
 * - llm_list_models { provider: LlmProvider } -> string[]
 * - stt_transcribe { wavBase64: string } -> string
 * - tts_synthesize { text: string } -> string（base64 音频，mp3）
 * - import_chatbox_config { dir: string } -> ChatboxImportResult
 * - load_chat_history () -> ChatMessage[]
 * - save_chat_history { messages: ChatMessage[] } -> void
 * - clear_chat_history () -> void
 */
export const DEFAULT_CHATBOX_DIR = "D:\\Code\\Mine\\ChatBox";
