import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { listen } from "@tauri-apps/api/event";
import { loadConfig, loadConfigAsync, type PetConfig } from "./pet/config";
import { PetFSM } from "./pet/fsm";
import { bindInteract, type InteractHandles } from "./pet/interact";
import { releaseMic, startMimicRecord, stopAndPlayMimic } from "./pet/mimic";
import { PetRenderer } from "./pet/renderer";
import { pickReply } from "./pet/scripts";
import { speakText, warmVoices } from "./pet/tts";

type Mode = "work" | "play";

const appEl = document.getElementById("app")!;
const canvas = document.getElementById("pet-canvas") as HTMLCanvasElement;
const hud = document.getElementById("hud")!;
const talkBtn = document.getElementById("talk-btn") as HTMLButtonElement;
const chatBtn = document.getElementById("chat-btn") as HTMLButtonElement;
const bubble = document.getElementById("bubble")!;
const ctxMenu = document.getElementById("ctx-menu")!;

let cfg: PetConfig = loadConfig();
let mode: Mode = "play";
const fsm = new PetFSM();
const renderer = new PetRenderer(canvas);
const handles: InteractHandles = { lookX: 0, lookY: 0, dragging: false };

let mouthOpen = 0;
let lastFrame = 0;
let visible = true;
let busy = false;
let recording = false;
let hideMenuTimer: number | null = null;
let pointerOverMenu = false;

warmVoices();
void loadConfigAsync().then((c) => {
  cfg = c;
});

async function forceTransparentBg() {
  try {
    await getCurrentWebview().setBackgroundColor([0, 0, 0, 0]);
    await getCurrentWindow().setBackgroundColor([0, 0, 0, 0]);
  } catch (err) {
    console.warn("transparent bg", err);
  }
}
void forceTransparentBg();

function setMenuVisible(on: boolean) {
  hud.classList.toggle("visible", on && mode === "play");
}

function showMenu() {
  if (hideMenuTimer != null) {
    window.clearTimeout(hideMenuTimer);
    hideMenuTimer = null;
  }
  setMenuVisible(true);
}

function scheduleHideMenu(delayMs = 420) {
  if (hideMenuTimer != null) window.clearTimeout(hideMenuTimer);
  hideMenuTimer = window.setTimeout(() => {
    if (recording || pointerOverMenu || busy) return;
    setMenuVisible(false);
  }, delayMs);
}

/** Only reveal menu when pointer is near the pet (mid/lower canvas). */
function pointerNearPet(e: PointerEvent): boolean {
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  const x = (e.clientX - rect.left) / rect.width;
  const y = (e.clientY - rect.top) / rect.height;
  return x > 0.18 && x < 0.82 && y > 0.22 && y < 0.82;
}

function setHud() {
  document.body.classList.toggle("work-mode", mode === "work");
  if (mode !== "play") setMenuVisible(false);
}

function pinMenuBriefly() {
  showMenu();
  scheduleHideMenu(1400);
}

function showBubble(text: string) {
  bubble.hidden = false;
  bubble.textContent = text;
}

function hideBubble() {
  bubble.hidden = true;
  bubble.textContent = "";
}

async function applyMode(next: Mode) {
  mode = next;
  setHud();
  if (next === "play") fsm.wake();
}

async function startWindowDrag() {
  try {
    await getCurrentWindow().startDragging();
  } catch {
    /* browser preview */
  }
}

async function beginHoldTalk(from: "btn" | "pet") {
  if (busy || recording || mode !== "play") return;
  recording = true;
  talkBtn.classList.add("holding");
  canvas.classList.add("holding-talk");
  if (from === "btn") pinMenuBriefly();
  fsm.listen();
  showBubble("我在听…");

  try {
    await startMimicRecord();
  } catch {
    recording = false;
    talkBtn.classList.remove("holding");
    canvas.classList.remove("holding-talk");
    showBubble("打不开麦克风，看看权限");
    window.setTimeout(hideBubble, 2200);
    fsm.wake();
  }
}

async function endHoldTalk() {
  if (!recording) return;
  recording = false;
  busy = true;
  talkBtn.classList.remove("holding");
  canvas.classList.remove("holding-talk");
  talkBtn.disabled = true;
  showBubble("嘿嘿！");

  const ok = await stopAndPlayMimic(cfg.mimicPitch, (p) => {
    mouthOpen = p;
    if (p > 0.1) fsm.talk(400);
  });
  mouthOpen = 0;
  if (!ok) {
    showBubble("没听清，再按住说久一点");
    window.setTimeout(hideBubble, 1600);
  } else {
    window.setTimeout(hideBubble, 400);
  }
  talkBtn.disabled = false;
  busy = false;
  fsm.wake();
  if (!pointerOverMenu) scheduleHideMenu(700);
}

bindInteract(canvas, fsm, handles, {
  onDragStart: () => {
    void startWindowDrag();
  },
  onHoldTalkStart: () => {
    void beginHoldTalk("pet");
  },
  onHoldTalkEnd: () => {
    void endHoldTalk();
  },
  isHoldTalking: () => recording,
});

async function doChat() {
  if (busy || recording) return;
  busy = true;
  pinMenuBriefly();
  const line = pickReply(cfg);
  showBubble(line);
  fsm.talk(Math.max(1600, line.length * 240));
  await speakText(line, (p) => {
    mouthOpen = p;
  });
  mouthOpen = 0;
  window.setTimeout(hideBubble, 600);
  busy = false;
  fsm.wake();
}

canvas.addEventListener("pointermove", (e) => {
  if (mode !== "play") return;
  if (pointerNearPet(e)) showMenu();
  else if (!pointerOverMenu && !recording) scheduleHideMenu(280);
});
canvas.addEventListener("pointerleave", () => {
  if (!pointerOverMenu && !recording) scheduleHideMenu(320);
});

hud.addEventListener("pointerenter", () => {
  pointerOverMenu = true;
  showMenu();
});
hud.addEventListener("pointerleave", () => {
  pointerOverMenu = false;
  if (!recording) scheduleHideMenu(260);
});

// Leaving the whole window should always dismiss the menu.
appEl.addEventListener("pointerleave", () => {
  pointerOverMenu = false;
  if (!recording) scheduleHideMenu(120);
});

talkBtn.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  talkBtn.setPointerCapture(e.pointerId);
  void beginHoldTalk("btn");
});
talkBtn.addEventListener("pointerup", (e) => {
  e.preventDefault();
  e.stopPropagation();
  try {
    talkBtn.releasePointerCapture(e.pointerId);
  } catch {
    /* ignore */
  }
  void endHoldTalk();
  scheduleHideMenu(900);
});
talkBtn.addEventListener("pointercancel", () => {
  void endHoldTalk();
  scheduleHideMenu(400);
});

chatBtn.addEventListener("click", (e) => {
  e.preventDefault();
  e.stopPropagation();
  void doChat();
});

function hideCtxMenu() {
  ctxMenu.hidden = true;
}

function showCtxMenu(clientX: number, clientY: number) {
  ctxMenu.hidden = false;
  const pad = 8;
  const menuW = ctxMenu.offsetWidth || 112;
  const menuH = ctxMenu.offsetHeight || 72;
  const x = Math.min(clientX, window.innerWidth - menuW - pad);
  const y = Math.min(clientY, window.innerHeight - menuH - pad);
  ctxMenu.style.left = `${Math.max(pad, x)}px`;
  ctxMenu.style.top = `${Math.max(pad, y)}px`;
}

async function openSettings() {
  try {
    await invoke("open_settings_window");
  } catch (err) {
    console.error(err);
    showBubble("打不开设置，试试托盘右键");
    window.setTimeout(hideBubble, 2000);
  }
}

async function quitApp() {
  try {
    await invoke("quit_app");
  } catch {
    try {
      await getCurrentWindow().close();
    } catch {
      window.close();
    }
  }
}

// Block WebView image save menu; use our own 设置 / 退出.
document.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  e.stopPropagation();
  showCtxMenu(e.clientX, e.clientY);
});

ctxMenu.addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest("button");
  if (!btn) return;
  const action = btn.getAttribute("data-action");
  hideCtxMenu();
  if (action === "settings") void openSettings();
  if (action === "quit") void quitApp();
});

document.addEventListener("pointerdown", (e) => {
  if (ctxMenu.hidden) return;
  if (e.target instanceof Node && ctxMenu.contains(e.target)) return;
  hideCtxMenu();
});

window.addEventListener("blur", hideCtxMenu);
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") hideCtxMenu();
});

window.addEventListener("storage", (e) => {
  if (e.key === "desk-pet-config" || e.key === "desk-pet-config-ping") {
    cfg = loadConfig();
  }
});

window.addEventListener("pet-config", ((e: CustomEvent<PetConfig>) => {
  cfg = e.detail;
}) as EventListener);

document.addEventListener("visibilitychange", () => {
  visible = document.visibilityState === "visible";
});

window.addEventListener("beforeunload", () => {
  releaseMic();
});

async function bootEvents() {
  try {
    await listen<{ mode: Mode }>("mode-changed", (ev) => {
      void applyMode(ev.payload.mode);
    });
    await listen("tray-toggle", async () => {
      const next: Mode = mode === "work" ? "play" : "work";
      await invoke("set_mode", { mode: next });
      await applyMode(next);
    });
    await listen("config-changed", () => {
      void loadConfigAsync().then((c) => {
        cfg = c;
      });
    });
  } catch {
    window.addEventListener("keydown", (e) => {
      if (e.key.toLowerCase() === "p") {
        void applyMode(mode === "work" ? "play" : "work");
      }
    });
  }
}

function loop(now: number) {
  requestAnimationFrame(loop);
  if (!visible) return;

  const idle = fsm.state === "idle" || fsm.state === "sleep";
  const minDelta = idle ? 1000 / 15 : 1000 / 30;
  if (now - lastFrame < minDelta) return;
  lastFrame = now;

  fsm.tick(now);
  handles.lookX *= 0.96;
  handles.lookY *= 0.96;

  renderer.draw({
    cfg,
    state: fsm.state,
    time: now,
    lookX: handles.lookX,
    lookY: handles.lookY,
    mouthOpen,
    dragging: handles.dragging,
    playMode: mode === "play",
  });
}

setHud();
fsm.wake();
void bootEvents();
requestAnimationFrame(loop);
