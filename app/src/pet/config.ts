import { invoke } from "@tauri-apps/api/core";

export type PetShape =
  | "circle"
  | "oval"
  | "squircle"
  | "pill"
  | "triangle"
  | "hexagon"
  | "cloud"
  | "teardrop"
  | "blob";

export const SHAPE_OPTIONS: { value: PetShape; label: string }[] = [
  { value: "circle", label: "圆" },
  { value: "oval", label: "椭圆" },
  { value: "squircle", label: "圆角方" },
  { value: "pill", label: "胶囊" },
  { value: "triangle", label: "圆角三角" },
  { value: "hexagon", label: "六边" },
  { value: "cloud", label: "云朵" },
  { value: "teardrop", label: "水滴" },
  { value: "blob", label: "软团" },
];

export type IdleActivity = "off" | "low" | "normal" | "high";

export const IDLE_ACTIVITY_OPTIONS: { value: IdleActivity; label: string }[] = [
  { value: "off", label: "关闭" },
  { value: "low", label: "安静" },
  { value: "normal", label: "正常" },
  { value: "high", label: "活泼" },
];

export interface PetConfig {
  bodyColor: string;
  eyeColor: string;
  scale: number;
  shape: PetShape;
  opacity: number;
  childName: string;
  /** Playback rate for 学我说话 (1.05–2.0). */
  mimicPitch: number;
  /** 闲置小动作频率。 */
  idleActivity: IdleActivity;
  /** 多少分钟没互动后睡着，0 = 不睡。 */
  sleepAfterMin: number;
  /** 视线是否跟随全屏鼠标。 */
  followCursor: boolean;
  /** 交互小音效开关。 */
  sfxEnabled: boolean;
  /** 语音音量 0~1：复读 + 对话朗读。 */
  voiceVolume: number;
  /** 交互音效音量 0~1。 */
  sfxVolume: number;
}

export const DEFAULT_CONFIG: PetConfig = {
  bodyColor: "#1D8CFF",
  eyeColor: "#FFFFFF",
  scale: 1,
  shape: "circle",
  opacity: 1,
  childName: "宝贝",
  mimicPitch: 1.35,
  idleActivity: "normal",
  sleepAfterMin: 3,
  followCursor: true,
  sfxEnabled: true,
  voiceVolume: 1,
  sfxVolume: 0.85,
};

const SHAPE_MIGRATE: Record<string, PetShape> = {
  capsule: "pill",
  bot: "squircle",
  bean: "blob",
  heart: "circle",
  star: "circle",
  diamond: "circle",
};

const VALID_SHAPES = new Set<string>(SHAPE_OPTIONS.map((s) => s.value));

/** v1 的灰蓝配色，读到就换成新默认（只匹配旧调色板，不影响用户新选的颜色）。 */
const OLD_BODY = new Set(
  [
    "#2A2E36", "#4A5560", "#6B5B4E", "#F2C4B0", "#E8B86D", "#F3EFE6",
    "#C9B8D9", "#8EB8D8", "#7A9E7E", "#D4A5A5", "#B8C4CE", "#E8D5C4",
  ].map((c) => c.toLowerCase()),
);

/** 把旧存档迁移到当前结构，并补全缺省字段。 */
export function normalizeConfig(raw: unknown): PetConfig {
  const src = (raw && typeof raw === "object" ? raw : {}) as Record<
    string,
    unknown
  >;
  const merged = { ...DEFAULT_CONFIG, ...src } as PetConfig;

  const shape = String(merged.shape);
  if (!VALID_SHAPES.has(shape)) {
    merged.shape = SHAPE_MIGRATE[shape] ?? DEFAULT_CONFIG.shape;
  }
  if (OLD_BODY.has(String(merged.bodyColor).toLowerCase())) {
    merged.bodyColor = DEFAULT_CONFIG.bodyColor;
    merged.eyeColor = DEFAULT_CONFIG.eyeColor;
  }
  if (!["off", "low", "normal", "high"].includes(merged.idleActivity)) {
    merged.idleActivity = DEFAULT_CONFIG.idleActivity;
  }
  merged.sleepAfterMin = Number.isFinite(Number(merged.sleepAfterMin))
    ? Math.max(0, Math.min(60, Number(merged.sleepAfterMin)))
    : DEFAULT_CONFIG.sleepAfterMin;
  merged.followCursor = merged.followCursor !== false;
  merged.sfxEnabled = merged.sfxEnabled !== false;
  merged.voiceVolume = clamp01(
    Number(merged.voiceVolume),
    DEFAULT_CONFIG.voiceVolume,
  );
  merged.sfxVolume = clamp01(Number(merged.sfxVolume), DEFAULT_CONFIG.sfxVolume);
  delete (merged as unknown as Record<string, unknown>).showMouth;
  return merged;
}

function clamp01(v: number, fallback: number): number {
  if (!Number.isFinite(v)) return fallback;
  return Math.min(1, Math.max(0, v));
}

export function loadConfig(): PetConfig {
  try {
    const raw = localStorage.getItem("desk-pet-config");
    if (!raw) return { ...DEFAULT_CONFIG };
    return normalizeConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function saveConfig(cfg: PetConfig): void {
  localStorage.setItem("desk-pet-config", JSON.stringify(cfg));
  window.dispatchEvent(new CustomEvent("pet-config", { detail: cfg }));
}

export async function loadConfigAsync(): Promise<PetConfig> {
  try {
    const cfg = await invoke<PetConfig>("load_pet_config");
    const merged = normalizeConfig(cfg);
    saveConfig(merged);
    return merged;
  } catch {
    return loadConfig();
  }
}

export async function saveConfigAsync(cfg: PetConfig): Promise<void> {
  saveConfig(cfg);
  try {
    await invoke("save_pet_config", { config: cfg });
  } catch {
    /* browser preview */
  }
}
