import { invoke } from "@tauri-apps/api/core";

export type PetShape =
  | "circle"
  | "squircle"
  | "capsule"
  | "teardrop"
  | "hexagon"
  | "diamond"
  | "heart"
  | "star"
  | "bot"
  | "oval"
  | "bean"
  | "cloud";

export const SHAPE_OPTIONS: { value: PetShape; label: string }[] = [
  { value: "squircle", label: "圆角方" },
  { value: "circle", label: "圆" },
  { value: "oval", label: "椭圆" },
  { value: "capsule", label: "胶囊" },
  { value: "teardrop", label: "水滴" },
  { value: "hexagon", label: "六边" },
  { value: "diamond", label: "菱形" },
  { value: "heart", label: "爱心" },
  { value: "star", label: "星星" },
  { value: "bot", label: "方块机器人" },
  { value: "bean", label: "豆子" },
  { value: "cloud", label: "云朵" },
];

export interface PetConfig {
  bodyColor: string;
  eyeColor: string;
  scale: number;
  shape: PetShape;
  opacity: number;
  showMouth: boolean;
  childName: string;
  /** Playback rate for 学我说话 (1.05–2.0). */
  mimicPitch: number;
}

export const DEFAULT_CONFIG: PetConfig = {
  bodyColor: "#1a1a1e",
  eyeColor: "#7dd3fc",
  scale: 1,
  shape: "squircle",
  opacity: 0.96,
  showMouth: true,
  childName: "宝贝",
  mimicPitch: 1.45,
};

export function loadConfig(): PetConfig {
  try {
    const raw = localStorage.getItem("desk-pet-config");
    if (!raw) return { ...DEFAULT_CONFIG };
    return { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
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
    const merged = { ...DEFAULT_CONFIG, ...cfg };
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
