import {
  DEFAULT_CONFIG,
  IDLE_ACTIVITY_OPTIONS,
  loadConfigAsync,
  saveConfigAsync,
  SHAPE_OPTIONS,
  type IdleActivity,
  type PetConfig,
  type PetShape,
} from "./pet/config";
import { mountLlmPanel } from "./llm/settingsPanel";
import { drawPetPreview } from "./pet/renderer";
import {
  applyTheme,
  BODY_SWATCHES,
  BUILTIN_THEMES,
  EYE_SWATCHES,
  matchThemeId,
} from "./pet/themes";

function $(id: string) {
  return document.getElementById(id) as HTMLInputElement;
}

/** 当前完整配置：保留表单里没有的字段（例如后续步骤加的大模型配置）。 */
let current: PetConfig = { ...DEFAULT_CONFIG };

function fillSelect(
  id: string,
  options: readonly { value: string; label: string }[],
) {
  const sel = document.getElementById(id) as HTMLSelectElement | null;
  if (!sel) return;
  sel.innerHTML = "";
  for (const o of options) {
    const opt = document.createElement("option");
    opt.value = o.value;
    opt.textContent = o.label;
    sel.appendChild(opt);
  }
}

function sleepLabel(min: number): string {
  return min <= 0 ? "不睡" : `${min} 分钟`;
}

function volLabel(v: number): string {
  return `${Math.round(v * 100)}%`;
}

function updateLabels(cfg: PetConfig) {
  document.getElementById("scaleVal")!.textContent = cfg.scale.toFixed(2);
  document.getElementById("opacityVal")!.textContent =
    Math.round(cfg.opacity * 100) + "%";
  document.getElementById("pitchVal")!.textContent = cfg.mimicPitch.toFixed(2);
  document.getElementById("sleepVal")!.textContent = sleepLabel(
    cfg.sleepAfterMin,
  );
  document.getElementById("voiceVolVal")!.textContent = volLabel(cfg.voiceVolume);
  document.getElementById("sfxVolVal")!.textContent = volLabel(cfg.sfxVolume);
}

function drawLivePreview(cfg: PetConfig) {
  const c = document.getElementById("livePreview") as HTMLCanvasElement | null;
  if (c) drawPetPreview(c, cfg);
}

function applyToForm(cfg: PetConfig) {
  current = cfg;
  $("bodyColor").value = cfg.bodyColor;
  $("eyeColor").value = cfg.eyeColor;
  ($("shape") as unknown as HTMLSelectElement).value = cfg.shape;
  $("scale").value = String(cfg.scale);
  $("opacity").value = String(cfg.opacity);
  $("childName").value = cfg.childName;
  $("mimicPitch").value = String(cfg.mimicPitch);
  ($("idleActivity") as unknown as HTMLSelectElement).value = cfg.idleActivity;
  $("sleepAfterMin").value = String(cfg.sleepAfterMin);
  $("followCursor").checked = cfg.followCursor;
  $("sfxEnabled").checked = cfg.sfxEnabled;
  $("voiceVolume").value = String(cfg.voiceVolume);
  $("sfxVolume").value = String(cfg.sfxVolume);
  updateLabels(cfg);
  syncThemeSelection(cfg);
  syncSwatchActive("bodySwatches", cfg.bodyColor);
  syncSwatchActive("eyeSwatches", cfg.eyeColor);
  drawLivePreview(cfg);
}

function readForm(): PetConfig {
  return {
    ...current,
    bodyColor: $("bodyColor").value,
    eyeColor: $("eyeColor").value,
    shape: ($("shape") as unknown as HTMLSelectElement).value as PetShape,
    scale: Number($("scale").value),
    opacity: Number($("opacity").value),
    childName: $("childName").value.trim() || "宝贝",
    mimicPitch: Number($("mimicPitch").value),
    idleActivity: ($("idleActivity") as unknown as HTMLSelectElement)
      .value as IdleActivity,
    sleepAfterMin: Number($("sleepAfterMin").value),
    followCursor: $("followCursor").checked,
    sfxEnabled: $("sfxEnabled").checked,
    voiceVolume: Number($("voiceVolume").value),
    sfxVolume: Number($("sfxVolume").value),
  };
}

function syncThemeSelection(cfg: PetConfig) {
  const active = matchThemeId(cfg);
  document.querySelectorAll<HTMLButtonElement>(".theme-card").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.themeId === active);
  });
}

function syncSwatchActive(rowId: string, color: string) {
  const row = document.getElementById(rowId);
  if (!row) return;
  const lower = color.toLowerCase();
  row.querySelectorAll<HTMLButtonElement>(".swatch").forEach((btn) => {
    btn.classList.toggle(
      "active",
      (btn.dataset.color || "").toLowerCase() === lower,
    );
  });
}

function renderThemes(onPick: (cfg: PetConfig) => void) {
  const grid = document.getElementById("themeGrid");
  if (!grid) return;
  grid.innerHTML = "";
  for (const theme of BUILTIN_THEMES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "theme-card";
    btn.dataset.themeId = theme.id;
    btn.title = theme.name;

    const canvas = document.createElement("canvas");
    canvas.className = "theme-preview";
    canvas.width = 48;
    canvas.height = 48;
    const name = document.createElement("span");
    name.className = "theme-name";
    name.textContent = theme.name;
    btn.append(canvas, name);

    drawPetPreview(canvas, applyTheme(DEFAULT_CONFIG, theme));

    btn.addEventListener("click", () => {
      const next = applyTheme(readForm(), theme);
      applyToForm(next);
      onPick(next);
    });
    grid.appendChild(btn);
  }
}

function renderSwatches(
  rowId: string,
  colors: readonly string[],
  inputId: string,
  onPick: () => void,
) {
  const row = document.getElementById(rowId);
  if (!row) return;
  row.innerHTML = "";
  for (const color of colors) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "swatch";
    btn.dataset.color = color;
    btn.style.background = color;
    btn.title = color;
    btn.addEventListener("click", () => {
      $(inputId).value = color;
      onPick();
    });
    row.appendChild(btn);
  }
}

async function bind() {
  const root = document.getElementById("settings-root");
  if (!root) {
    document.body.innerHTML =
      '<p style="padding:24px;font-family:sans-serif">设置页面加载失败</p>';
    return;
  }
  root.hidden = false;

  fillSelect("shape", SHAPE_OPTIONS);
  fillSelect("idleActivity", IDLE_ACTIVITY_OPTIONS);

  const persist = () => {
    const cfg = readForm();
    current = cfg;
    updateLabels(cfg);
    syncThemeSelection(cfg);
    syncSwatchActive("bodySwatches", cfg.bodyColor);
    syncSwatchActive("eyeSwatches", cfg.eyeColor);
    drawLivePreview(cfg);
    void saveConfigAsync(cfg);
  };

  renderThemes((cfg) => {
    void saveConfigAsync(cfg);
  });
  renderSwatches("bodySwatches", BODY_SWATCHES, "bodyColor", persist);
  renderSwatches("eyeSwatches", EYE_SWATCHES, "eyeColor", persist);

  try {
    applyToForm(await loadConfigAsync());
  } catch (e) {
    console.error(e);
    applyToForm(DEFAULT_CONFIG);
  }

  for (const id of [
    "bodyColor",
    "eyeColor",
    "shape",
    "scale",
    "opacity",
    "childName",
    "mimicPitch",
    "idleActivity",
    "sleepAfterMin",
    "followCursor",
    "sfxEnabled",
    "voiceVolume",
    "sfxVolume",
  ]) {
    $(id).addEventListener("input", persist);
    $(id).addEventListener("change", persist);
  }

  const llmBody = document.getElementById("llmBody");
  if (llmBody) void mountLlmPanel(llmBody);

  document.getElementById("reset")!.addEventListener("click", () => {
    const next = { ...current, ...DEFAULT_CONFIG };
    void saveConfigAsync(next).then(() => applyToForm(next));
  });

  document.getElementById("close")!.addEventListener("click", async () => {
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      await getCurrentWindow().close();
    } catch {
      window.close();
    }
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => void bind());
} else {
  void bind();
}
