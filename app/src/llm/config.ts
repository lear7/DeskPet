import { listen } from "@tauri-apps/api/event";
import { call, inTauri } from "./bridge";
import { DEFAULT_LLM_CONFIG, type LlmConfig, type LlmProvider } from "./types";

type Plain = Record<string, unknown>;

function isPlain(v: unknown): v is Plain {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** 以 base 为模板深合并 raw：类型不符或缺失的字段保留默认值；数组整体替换。 */
function deepMerge<T>(base: T, raw: unknown): T {
  if (!isPlain(base) || !isPlain(raw)) return base;
  const out: Plain = { ...base };
  for (const key of Object.keys(base)) {
    const def = (base as Plain)[key];
    const val = raw[key];
    if (val === undefined || val === null) continue;
    if (isPlain(def)) {
      out[key] = deepMerge(def, val);
    } else if (Array.isArray(def)) {
      if (Array.isArray(val)) out[key] = val;
    } else if (typeof def === typeof val) {
      out[key] = val;
    }
  }
  return out as T;
}

function normalizeProvider(p: unknown): LlmProvider | null {
  if (!isPlain(p)) return null;
  const apiType = p.apiType === "anthropic" ? "anthropic" : "openai";
  return {
    id: typeof p.id === "string" ? p.id : "",
    name: typeof p.name === "string" ? p.name : "",
    apiType,
    apiBaseUrl: typeof p.apiBaseUrl === "string" ? p.apiBaseUrl : "",
    apiKey: typeof p.apiKey === "string" ? p.apiKey : "",
    model: typeof p.model === "string" ? p.model : "",
    modelOptions: Array.isArray(p.modelOptions)
      ? p.modelOptions.filter((m): m is string => typeof m === "string")
      : [],
  };
}

export function mergeLlmConfig(raw: unknown): LlmConfig {
  const merged = deepMerge(DEFAULT_LLM_CONFIG, raw);
  const providers = isPlain(raw) && Array.isArray(raw.providers) ? raw.providers : [];
  return {
    ...merged,
    stt: { mode: merged.stt.mode === "off" ? "off" : "system" },
    providers: providers.map(normalizeProvider).filter((p): p is LlmProvider => p !== null),
  };
}

function cloneDefault(): LlmConfig {
  return mergeLlmConfig(null);
}

let cached: LlmConfig = cloneDefault();
let loaded = false;

/** 从 Rust 读取配置（apiKey 为掩码），更新缓存。浏览器预览里会 reject。 */
export async function loadLlmConfig(): Promise<LlmConfig> {
  const raw = await call<unknown>("load_llm_config");
  cached = mergeLlmConfig(raw);
  loaded = true;
  return cached;
}

/** 保存后重新读取一次，缓存里不会留下明文 key。 */
export async function saveLlmConfig(cfg: LlmConfig): Promise<LlmConfig> {
  await call("save_llm_config", { config: cfg });
  try {
    return await loadLlmConfig();
  } catch {
    return cached;
  }
}

/** 同步读缓存；还没加载过时是默认配置。 */
export function getLlmConfig(): LlmConfig {
  return cached;
}

export function isLlmConfigLoaded(): boolean {
  return loaded;
}

/** 监听 llm-config-changed；回调前会先刷新缓存。返回取消函数。 */
export function onLlmConfigChanged(cb: (cfg: LlmConfig) => void): () => void {
  if (!inTauri()) return () => {};
  let off: (() => void) | null = null;
  let cancelled = false;

  void listen<unknown>("llm-config-changed", async (ev) => {
    let next: LlmConfig | null = null;
    if (isPlain(ev.payload) && Array.isArray(ev.payload.providers)) {
      next = mergeLlmConfig(ev.payload);
      cached = next;
      loaded = true;
    } else {
      try {
        next = await loadLlmConfig();
      } catch {
        return;
      }
    }
    if (!cancelled) cb(next);
  })
    .then((un) => {
      if (cancelled) un();
      else off = un;
    })
    .catch(() => {});

  return () => {
    cancelled = true;
    off?.();
    off = null;
  };
}

export function activeProvider(cfg: LlmConfig): LlmProvider | null {
  if (cfg.providers.length === 0) return null;
  return cfg.providers.find((p) => p.id === cfg.activeProviderId) ?? cfg.providers[0] ?? null;
}

function isLocalUrl(url: string): boolean {
  return /^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\]|192\.168\.|10\.)/i.test(url.trim());
}

/** 有可用的供应商：地址、模型齐全，且（非本地服务时）有密钥。 */
export function isLlmReady(cfg: LlmConfig): boolean {
  const p = activeProvider(cfg);
  if (!p) return false;
  if (!p.apiBaseUrl.trim() || !p.model.trim()) return false;
  if (!p.apiKey.trim() && !isLocalUrl(p.apiBaseUrl)) return false;
  return true;
}
