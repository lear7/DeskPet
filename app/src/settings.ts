import {
  DEFAULT_CONFIG,
  loadConfigAsync,
  saveConfigAsync,
  type PetConfig,
  type PetShape,
} from "./pet/config";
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

function applyToForm(cfg: PetConfig) {
  $("bodyColor").value = cfg.bodyColor;
  $("eyeColor").value = cfg.eyeColor;
  ($("shape") as unknown as HTMLSelectElement).value = cfg.shape;
  $("scale").value = String(cfg.scale);
  $("opacity").value = String(cfg.opacity);
  ($("showMouth") as HTMLInputElement).checked = cfg.showMouth;
  $("childName").value = cfg.childName;
  $("mimicPitch").value = String(cfg.mimicPitch);
  document.getElementById("scaleVal")!.textContent = cfg.scale.toFixed(2);
  document.getElementById("opacityVal")!.textContent =
    Math.round(cfg.opacity * 100) + "%";
  document.getElementById("pitchVal")!.textContent = cfg.mimicPitch.toFixed(2);
  syncThemeSelection(cfg);
  syncSwatchActive("bodySwatches", cfg.bodyColor);
  syncSwatchActive("eyeSwatches", cfg.eyeColor);
}

function readForm(): PetConfig {
  return {
    bodyColor: $("bodyColor").value,
    eyeColor: $("eyeColor").value,
    shape: ($("shape") as unknown as HTMLSelectElement).value as PetShape,
    scale: Number($("scale").value),
    opacity: Number($("opacity").value),
    showMouth: ($("showMouth") as HTMLInputElement).checked,
    childName: $("childName").value.trim() || "宝贝",
    mimicPitch: Number($("mimicPitch").value),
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
    btn.innerHTML = `
      <span class="theme-preview" style="--body:${theme.bodyColor};--eye:${theme.eyeColor}"></span>
      <span class="theme-name">${theme.name}</span>
    `;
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

  const persist = () => {
    const cfg = readForm();
    document.getElementById("scaleVal")!.textContent = cfg.scale.toFixed(2);
    document.getElementById("opacityVal")!.textContent =
      Math.round(cfg.opacity * 100) + "%";
    document.getElementById("pitchVal")!.textContent = cfg.mimicPitch.toFixed(2);
    syncThemeSelection(cfg);
    syncSwatchActive("bodySwatches", cfg.bodyColor);
    syncSwatchActive("eyeSwatches", cfg.eyeColor);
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
    "showMouth",
    "childName",
    "mimicPitch",
  ]) {
    $(id).addEventListener("input", persist);
    $(id).addEventListener("change", persist);
  }

  document.getElementById("reset")!.addEventListener("click", () => {
    void saveConfigAsync({ ...DEFAULT_CONFIG }).then(() =>
      applyToForm(DEFAULT_CONFIG),
    );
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
