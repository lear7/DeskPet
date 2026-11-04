import type { PetConfig, PetShape } from "./config";

export interface PetTheme {
  id: string;
  name: string;
  bodyColor: string;
  eyeColor: string;
  shape: PetShape;
}

/** 10 curated looks: body + eye + shape. */
export const BUILTIN_THEMES: PetTheme[] = [
  {
    id: "midnight",
    name: "午夜青",
    bodyColor: "#1A1A1E",
    eyeColor: "#4FC3F7",
    shape: "squircle",
  },
  {
    id: "sakura",
    name: "樱花粉",
    bodyColor: "#F8BBD9",
    eyeColor: "#E91E63",
    shape: "heart",
  },
  {
    id: "mint",
    name: "薄荷绿",
    bodyColor: "#00695C",
    eyeColor: "#69F0AE",
    shape: "bean",
  },
  {
    id: "sunset",
    name: "日落橙",
    bodyColor: "#EF6C00",
    eyeColor: "#FFE082",
    shape: "teardrop",
  },
  {
    id: "nebula",
    name: "星空紫",
    bodyColor: "#4527A0",
    eyeColor: "#EA80FC",
    shape: "star",
  },
  {
    id: "sky",
    name: "晴空蓝",
    bodyColor: "#0288D1",
    eyeColor: "#E1F5FE",
    shape: "cloud",
  },
  {
    id: "graphite",
    name: "石墨灰",
    bodyColor: "#37474F",
    eyeColor: "#80CBC4",
    shape: "bot",
  },
  {
    id: "lemon",
    name: "柠檬黄",
    bodyColor: "#FDD835",
    eyeColor: "#212121",
    shape: "circle",
  },
  {
    id: "coral",
    name: "珊瑚红",
    bodyColor: "#C62828",
    eyeColor: "#FFCDD2",
    shape: "diamond",
  },
  {
    id: "cream",
    name: "奶油豆",
    bodyColor: "#FFE0B2",
    eyeColor: "#FF6F00",
    shape: "oval",
  },
];

/** Material-ish body swatches (richer / darker friendly). */
export const BODY_SWATCHES = [
  "#212121",
  "#37474F",
  "#5D4037",
  "#C62828",
  "#AD1457",
  "#6A1B9A",
  "#4527A0",
  "#283593",
  "#1565C0",
  "#0277BD",
  "#00838F",
  "#00695C",
  "#2E7D32",
  "#F9A825",
  "#EF6C00",
  "#F8BBD9",
  "#FFE0B2",
  "#E0E0E0",
] as const;

/** Material-ish eye / accent swatches (bright). */
export const EYE_SWATCHES = [
  "#FFFFFF",
  "#FFEB3B",
  "#FFC107",
  "#FF9800",
  "#FF5722",
  "#F44336",
  "#E91E63",
  "#EA80FC",
  "#7C4DFF",
  "#3D5AFE",
  "#2196F3",
  "#4FC3F7",
  "#00E5FF",
  "#1DE9B6",
  "#69F0AE",
  "#B2FF59",
  "#80CBC4",
  "#FFCDD2",
] as const;

export function applyTheme(
  cfg: PetConfig,
  theme: PetTheme,
): PetConfig {
  return {
    ...cfg,
    bodyColor: theme.bodyColor,
    eyeColor: theme.eyeColor,
    shape: theme.shape,
  };
}

export function matchThemeId(cfg: PetConfig): string | null {
  const hit = BUILTIN_THEMES.find(
    (t) =>
      t.bodyColor.toLowerCase() === cfg.bodyColor.toLowerCase() &&
      t.eyeColor.toLowerCase() === cfg.eyeColor.toLowerCase() &&
      t.shape === cfg.shape,
  );
  return hit?.id ?? null;
}
