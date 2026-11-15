import type { PetConfig, PetShape } from "./config";

export interface PetTheme {
  id: string;
  name: string;
  bodyColor: string;
  eyeColor: string;
  shape: PetShape;
}

/** Grok Bot 调色板：高饱和纯色，白色眼睛。 */
export const PALETTE = {
  blue: "#1D8CFF",
  orange: "#FF6A13",
  teal: "#12B5A5",
  red: "#FF2D55",
  pink: "#FF3FA4",
  purple: "#8B5CF6",
  amber: "#FF9F0A",
  brown: "#8E5A32",
  black: "#111111",
  green: "#22C55E",
  grey: "#8E8E93",
  indigo: "#5B5CF0",
} as const;

const WHITE = "#FFFFFF";

export const BUILTIN_THEMES: PetTheme[] = [
  { id: "bubble", name: "蓝泡泡", bodyColor: PALETTE.blue, eyeColor: WHITE, shape: "circle" },
  { id: "tangerine", name: "橘团子", bodyColor: PALETTE.orange, eyeColor: WHITE, shape: "blob" },
  { id: "mint", name: "青方方", bodyColor: PALETTE.teal, eyeColor: WHITE, shape: "squircle" },
  { id: "cherry", name: "红胶囊", bodyColor: PALETTE.red, eyeColor: WHITE, shape: "pill" },
  { id: "candy", name: "粉三角", bodyColor: PALETTE.pink, eyeColor: WHITE, shape: "triangle" },
  { id: "grape", name: "紫六边", bodyColor: PALETTE.purple, eyeColor: WHITE, shape: "hexagon" },
  { id: "honey", name: "琥珀云", bodyColor: PALETTE.amber, eyeColor: WHITE, shape: "cloud" },
  { id: "cocoa", name: "棕水滴", bodyColor: PALETTE.brown, eyeColor: WHITE, shape: "teardrop" },
  { id: "night", name: "黑球球", bodyColor: PALETTE.black, eyeColor: WHITE, shape: "circle" },
  { id: "leaf", name: "绿椭圆", bodyColor: PALETTE.green, eyeColor: WHITE, shape: "oval" },
  { id: "mist", name: "灰雨滴", bodyColor: PALETTE.grey, eyeColor: WHITE, shape: "teardrop" },
  { id: "dusk", name: "靛蓝方", bodyColor: PALETTE.indigo, eyeColor: WHITE, shape: "squircle" },
];

export const BODY_SWATCHES: readonly string[] = Object.values(PALETTE);

/** 眼睛颜色：默认纯白，其余是浅色/深色备选。 */
export const EYE_SWATCHES = [
  "#FFFFFF",
  "#FFF3C4",
  "#FFD9EC",
  "#D8F0FF",
  "#DFF8E6",
  "#FFE08A",
  "#111111",
  "#1D8CFF",
] as const;

export function applyTheme(cfg: PetConfig, theme: PetTheme): PetConfig {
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
