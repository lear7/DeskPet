import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { Behavior } from "./pet/behavior";
import { loadConfig, loadConfigAsync, type PetConfig } from "./pet/config";
import { PetFSM } from "./pet/fsm";
import {
  bindInteract,
  getPress,
  makeHandles,
  updateDrag,
} from "./pet/interact";
import {
  isEchoToyOn,
  releaseMic,
  startEchoToy,
  stopEchoToy,
} from "./pet/mimic";
import { petLayout, PetRenderer } from "./pet/renderer";
import { isTauri, tInvoke, tListen } from "./pet/tauri";
import { warmVoices } from "./pet/tts";
import { playActionSfx, setSfxEnabled, setSfxVolume, warmSfx } from "./audio/sfx";
import { getLlmConfig, VoiceChat, type VoiceChatState } from "./llm";
import type { Emotion } from "./pet/emotion";

type Mode = "work" | "play";

const appEl = document.getElementById("app")!;
const canvas = document.getElementById("pet-canvas") as HTMLCanvasElement;
const hud = document.getElementById("hud")!;
const talkBtn = document.getElementById("talk-btn") as HTMLButtonElement;
const chatBtn = document.getElementById("chat-btn") as HTMLButtonElement;
const kbdBtn = document.getElementById("kbd-btn") as HTMLButtonElement;
const callStatus = document.getElementById("call-status")!;
const chatBar = document.getElementById("chat-bar")!;
const chatInput = document.getElementById("chat-input") as HTMLInputElement;
const chatSend = document.getElementById("chat-send") as HTMLButtonElement;
const chatClose = document.getElementById("chat-close") as HTMLButtonElement;
const bubble = document.getElementById("bubble")!;
const ctxMenu = document.getElementById("ctx-menu")!;

let cfg: PetConfig = loadConfig();
let mode: Mode = "play";
const fsm = new PetFSM();
const renderer = new PetRenderer(canvas);
const handles = makeHandles();
const behavior = new Behavior(
  fsm,
  () => cfg.idleActivity,
  () => mode === "play",
);

let lastFrame = 0;
let visible = true;
let echoOn = false;
let chatState: VoiceChatState = "idle";
let pttHeld = false;
let emoHoldUntil = 0;
let speakTimer = 0;
let bubbleTimer = 0;
let hideMenuTimer: number | null = null;
let pointerOverMenu = false;

// 光标靠近检测
let cursorNear = false;
let lastNoticeAt = 0;
let lastHoverPeekAt = 0;

// 点击穿透区域
let regionsSent: number[] = [];
let fullSent = false;
let regionsCheckAt = 0;
const regionLayout = petLayout(1, 1, cfg, true);

fsm.onAction((a, arg) => {
  renderer.perform(a, arg);
  playActionSfx(a);
});
fsm.onChange(() => {
  renderer.level = 2;
});

warmVoices();
setSfxEnabled(cfg.sfxEnabled);
setSfxVolume(cfg.sfxVolume);

async function forceTransparentBg() {
  if (!isTauri) return;
  try {
    await getCurrentWebview().setBackgroundColor([0, 0, 0, 0]);
    await getCurrentWindow().setBackgroundColor([0, 0, 0, 0]);
  } catch (err) {
    console.warn("transparent bg", err);
  }
}
void forceTransparentBg();

// ── 命中区域（其余透明区域点击穿透） ────────────────

function collectRegions(out: number[]): number {
  const L = petLayout(
    canvas.clientWidth,
    canvas.clientHeight,
    cfg,
    mode === "play",
    regionLayout,
  );
  let n = 0;
  out[n++] = Math.round(L.x);
  out[n++] = Math.round(L.y);
  out[n++] = Math.round(L.bw);
  out[n++] = Math.round(L.bh);
  const push = (el: HTMLElement, pad: number) => {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    out[n++] = Math.round(r.left - pad);
    out[n++] = Math.round(r.top - pad);
    out[n++] = Math.round(r.width + pad * 2);
    out[n++] = Math.round(r.height + pad * 2);
  };
  if (mode === "play" && !chatBar.hidden) push(chatBar, 4);
  else if (mode === "play" && hud.classList.contains("visible")) push(hud, 4);
  if (!bubble.hidden) push(bubble, 2);
  return n;
}

const regionBuf: number[] = [];

function syncHitRegions(force = false) {
  if (!isTauri) return;
  const full = !ctxMenu.hidden;
  const n = collectRegions(regionBuf);
  let changed = force || full !== fullSent || n !== regionsSent.length;
  if (!changed) {
    for (let i = 0; i < n; i++) {
      if (Math.abs(regionBuf[i]! - regionsSent[i]!) > 2) {
        changed = true;
        break;
      }
    }
  }
  if (!changed) return;
  regionsSent = regionBuf.slice(0, n);
  fullSent = full;
  const regions: { x: number; y: number; w: number; h: number }[] = [];
  for (let i = 0; i + 3 < n; i += 4) {
    regions.push({
      x: regionBuf[i]!,
      y: regionBuf[i + 1]!,
      w: regionBuf[i + 2]!,
      h: regionBuf[i + 3]!,
    });
  }
  void tInvoke("set_hit_regions", { regions, full });
}

// ── HUD ───────────────────────────────────────────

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
    if (pointerOverMenu || isBusy()) return;
    setMenuVisible(false);
  }, delayMs);
}

function isBusy(): boolean {
  return echoOn || voiceChat.isBusy || voiceChat.isListening || pttHeld;
}

function pointerNearPet(x: number, y: number): boolean {
  const L = renderer.layout;
  if (L.size <= 0) return false;
  const pad = 14;
  return (
    x > L.x - pad &&
    x < L.x + L.bw + pad &&
    y > L.y - pad &&
    y < L.groundY + 12
  );
}

function petHit(x: number, y: number): boolean {
  const L = renderer.layout;
  return x >= L.x && x <= L.x + L.bw && y >= L.y && y <= L.y + L.bh;
}

function syncTalkBtn() {
  talkBtn.classList.toggle("on", echoOn);
  talkBtn.textContent = echoOn ? "开" : "听";
  talkBtn.title = echoOn ? "学说话已开（再点关闭）" : "打开学说话监听";
  canvas.classList.toggle("echo-on", echoOn);
}

const CALL_STATUS: Record<VoiceChatState, string> = {
  idle: "正在打开麦克风", listening: "可以说话", hearing: "正在听",
  transcribing: "正在识别", thinking: "正在想", speaking: "正在回答", error: "识别或对话出错",
};

function syncChatBtn() {
  const listening = voiceChat.isListening;
  chatBtn.classList.toggle("on", listening && !pttHeld);
  chatBtn.classList.toggle("hot", pttHeld);
  chatBtn.classList.toggle("busy", voiceChat.isBusy);
  chatBtn.textContent = listening ? "挂断" : "说";
  chatBtn.title = listening ? "结束连续对话并关闭麦克风" : "点一下开始连续对话；长按只问一句";
  chatBtn.setAttribute("aria-label", chatBtn.title);
  chatBtn.setAttribute("aria-pressed", String(listening));
  callStatus.hidden = !listening;
  if (listening) {
    const label = CALL_STATUS[chatState];
    if (callStatus.textContent !== label) callStatus.textContent = label;
    showMenu();
  }
  kbdBtn.classList.toggle("on", !chatBar.hidden);
}

function setHud() {
  document.body.classList.toggle("work-mode", mode === "work");
  if (mode !== "play") {
    setMenuVisible(false);
    if (echoOn) void setEchoToy(false);
    window.clearTimeout(pttTimer);
    pttDown = pttHeld = false;
    voiceChat.stopListening();
    closeInput();
    syncChatBtn();
  }
}

function pinMenuBriefly() {
  showMenu();
  scheduleHideMenu(1400);
}

function showBubble(text: string, kind: "" | "user" = "") {
  window.clearTimeout(bubbleTimer);
  bubbleTimer = 0;
  bubble.hidden = false;
  if (bubble.textContent !== text) bubble.textContent = text;
  bubble.className = kind;
  if (text.length > 22 || text.includes("\n")) bubble.classList.add("long");
  bubble.scrollTop = bubble.scrollHeight;
}

function hideBubble() {
  window.clearTimeout(bubbleTimer);
  bubbleTimer = 0;
  bubble.hidden = true;
  bubble.textContent = "";
  bubble.className = "";
}

function scheduleBubbleHide(ms: number) {
  window.clearTimeout(bubbleTimer);
  bubbleTimer = window.setTimeout(hideBubble, ms);
}

function flashBubble(text: string, ms = 2200) {
  showBubble(text);
  scheduleBubbleHide(ms);
}

function readingMs(): number {
  return Math.min(9000, 2200 + (bubble.textContent?.length ?? 0) * 70);
}

// ── 对话 ──────────────────────────────────────────

function onChatState(s: VoiceChatState) {
  chatState = s;
  window.clearTimeout(speakTimer);
  speakTimer = 0;
  switch (s) {
    case "listening":
    case "idle":
      if (fsm.state === "sleep") fsm.wake();
      else fsm.idle();
      fsm.setAudioLevel(0);
      if (!bubble.hidden) scheduleBubbleHide(readingMs());
      scheduleHideMenu(1200);
      break;
    case "hearing":
    case "transcribing":
      fsm.listen();
      break;
    case "thinking":
      fsm.think();
      if (bubble.hidden) showBubble("…");
      break;
    case "speaking": {
      const wait = emoHoldUntil - performance.now();
      if (wait > 0) {
        speakTimer = window.setTimeout(() => {
          if (chatState === "speaking") fsm.talk(0);
        }, wait);
      } else {
        fsm.talk(0);
      }
      break;
    }
    case "error":
      fsm.express("sad", 1600);
      break;
  }
  syncChatBtn();
}

function onChatEmotion(e: Emotion) {
  if (e === "neutral" || e === "thinking") return;
  emoHoldUntil = performance.now() + 1400;
  fsm.express(e, 1400);
}

const voiceChat = new VoiceChat({
  getContext: () => ({ childName: cfg.childName, petName: getLlmConfig().petName }),
  onState: onChatState,
  onEmotion: onChatEmotion,
  onSpeakLevel: (v) => fsm.setAudioLevel(v),
  onMicLevel: (v) => fsm.setMicLevel(v),
  onUserText: (t) => showBubble(`“${t}”`, "user"),
  onAssistantText: (text) => {
    if (text) showBubble(text);
  },
  onError: (msg) => flashBubble(msg, 3600),
});

function applyAudioSettings(c: PetConfig) {
  setSfxEnabled(c.sfxEnabled);
  setSfxVolume(c.sfxVolume);
  voiceChat.setVoiceVolume(c.voiceVolume);
}
applyAudioSettings(cfg);
void loadConfigAsync().then((c) => {
  cfg = c;
  applyAudioSettings(cfg);
});

async function toggleListening() {
  if (mode !== "play") return;
  pinMenuBriefly();
  if (voiceChat.isListening) {
    voiceChat.stopListening();
    flashBubble("通话已结束", 1100);
    syncChatBtn();
    return;
  }
  if (echoOn) await setEchoToy(false);
  if (mode !== "play") return;
  const opening = voiceChat.startListening();
  syncChatBtn();
  await opening;
  syncChatBtn();
}

let pttStart: Promise<boolean> | null = null;
let pttTimer = 0;
let pttDown = false;

function pttBegin() {
  pttHeld = true;
  pinMenuBriefly();
  syncChatBtn();
  pttStart = (async () => {
    if (echoOn) await setEchoToy(false);
    return voiceChat.pushToTalkStart();
  })();
}

function pttEnd() {
  const p = pttStart;
  pttStart = null;
  pttHeld = false;
  syncChatBtn();
  if (p) void p.then(() => voiceChat.pushToTalkEnd());
}

function openInput() {
  chatBar.hidden = false;
  document.body.classList.add("chat-open");
  syncChatBtn();
  syncHitRegions(true);
  if (isTauri) void getCurrentWindow().setFocus().catch(() => {});
  window.setTimeout(() => chatInput.focus(), 30);
}

function closeInput() {
  if (chatBar.hidden) return;
  chatBar.hidden = true;
  document.body.classList.remove("chat-open");
  chatInput.value = "";
  chatInput.blur();
  syncChatBtn();
  syncHitRegions(true);
  scheduleHideMenu(600);
}

async function submitInput() {
  const text = chatInput.value.trim();
  if (!text) return;
  chatInput.value = "";
  if (echoOn) await setEchoToy(false);
  await voiceChat.sendText(text);
  syncChatBtn();
}

async function applyMode(next: Mode) {
  if (next === mode) return;
  mode = next;
  setHud();
  renderer.perform("pop");
  syncHitRegions(true);
  if (next === "play") fsm.wake();
}

async function startWindowDrag() {
  if (!isTauri) return;
  try {
    await getCurrentWindow().startDragging();
  } catch {
    /* ignore */
  }
}

async function switchToPlay(): Promise<void> {
  await tInvoke("set_mode", { mode: "play" });
  await applyMode("play");
}

async function setEchoToy(on: boolean) {
  if (on === echoOn && on === isEchoToyOn()) {
    syncTalkBtn();
    return;
  }

  if (!on) {
    echoOn = false;
    syncTalkBtn();
    await stopEchoToy();
    fsm.setAudioLevel(0);
    hideBubble();
    fsm.idle();
    return;
  }

  voiceChat.stopListening();
  syncChatBtn();

  try {
    await startEchoToy({
      getPitch: () => cfg.mimicPitch,
      getVolume: () => cfg.voiceVolume,
      onHearing: () => {
        fsm.listen();
      },
      onSpeaking: (p) => {
        fsm.setAudioLevel(p);
        if (p > 0.1) fsm.talk(350);
      },
      onIdle: () => {
        fsm.setAudioLevel(0);
        if (echoOn) fsm.idle();
      },
      onError: (msg) => flashBubble(msg),
    });
    echoOn = true;
    syncTalkBtn();
    fsm.wake();
    flashBubble("我在听", 900);
  } catch {
    echoOn = false;
    syncTalkBtn();
    flashBubble("打不开麦克风，看看权限");
  }
}

bindInteract(canvas, fsm, handles, {
  onDragStart: () => {
    void startWindowDrag();
  },
  onDoubleClick: () => {
    if (mode === "work") {
      void switchToPlay();
      return true;
    }
    return false;
  },
  hitTest: petHit,
  onHover: () => {
    const now = performance.now();
    if (mode === "work" && now - lastHoverPeekAt > 4000) {
      lastHoverPeekAt = now;
      const L = renderer.layout;
      fsm.act(handles.cursorX < L.cx ? "peekL" : "peekR");
    }
  },
});

let tapAt = 0;
let tapX = 0;
let tapY = 0;
canvas.addEventListener("pointerdown", (e) => {
  tapAt = e.button === 0 && petHit(e.clientX, e.clientY) ? performance.now() : 0;
  tapX = e.clientX;
  tapY = e.clientY;
});
canvas.addEventListener("pointerup", (e) => {
  if (!tapAt) return;
  const quick = performance.now() - tapAt < 500;
  const still = Math.hypot(e.clientX - tapX, e.clientY - tapY) < 5;
  tapAt = 0;
  if (quick && still && voiceChat.isBusy) voiceChat.interrupt();
});

canvas.addEventListener("pointermove", (e) => {
  if (mode !== "play") return;
  if (pointerNearPet(e.clientX, e.clientY)) showMenu();
  else if (!pointerOverMenu) scheduleHideMenu(280);
});
canvas.addEventListener("pointerleave", () => {
  if (!pointerOverMenu) scheduleHideMenu(320);
});

hud.addEventListener("pointerenter", () => {
  pointerOverMenu = true;
  showMenu();
});
hud.addEventListener("pointerleave", () => {
  pointerOverMenu = false;
  scheduleHideMenu(260);
});

appEl.addEventListener("pointerleave", () => {
  pointerOverMenu = false;
  scheduleHideMenu(120);
});

talkBtn.addEventListener("click", (e) => {
  e.preventDefault();
  e.stopPropagation();
  pinMenuBriefly();
  void setEchoToy(!echoOn);
});

chatBtn.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  pttDown = true;
  try {
    chatBtn.setPointerCapture(e.pointerId);
  } catch {
    /* ignore */
  }
  window.clearTimeout(pttTimer);
  // 挂断按键不区分按压时长。
  if (!voiceChat.isListening) pttTimer = window.setTimeout(pttBegin, 400);
});

function chatBtnRelease() {
  if (!pttDown) return;
  pttDown = false;
  if (pttTimer) {
    window.clearTimeout(pttTimer);
    pttTimer = 0;
  }
  if (pttHeld) {
    pttEnd();
    return;
  }
  void toggleListening();
}

chatBtn.addEventListener("pointerup", (e) => {
  e.stopPropagation();
  chatBtnRelease();
});
chatBtn.addEventListener("pointercancel", () => {
  if (!pttDown) return;
  pttDown = false;
  window.clearTimeout(pttTimer);
  pttTimer = 0;
  if (pttHeld) pttEnd();
});
chatBtn.addEventListener("click", (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (e.detail === 0) void toggleListening();
});

kbdBtn.addEventListener("click", (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (chatBar.hidden) openInput();
  else closeInput();
});
chatSend.addEventListener("click", () => void submitInput());
chatClose.addEventListener("click", closeInput);
chatInput.addEventListener("keydown", (e) => {
  e.stopPropagation();
  if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) {
    e.preventDefault();
    void submitInput();
  } else if (e.key === "Escape") {
    closeInput();
  }
});

function hideCtxMenu() {
  if (ctxMenu.hidden) return;
  ctxMenu.hidden = true;
  syncHitRegions(true);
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
  syncHitRegions(true);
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
  if (e.key === "Escape") {
    hideCtxMenu();
    closeInput();
  }
});

window.addEventListener("storage", (e) => {
  if (e.key === "desk-pet-config" || e.key === "desk-pet-config-ping") {
    cfg = loadConfig();
    applyAudioSettings(cfg);
  }
});

window.addEventListener("pet-config", ((e: CustomEvent<PetConfig>) => {
  cfg = e.detail;
  applyAudioSettings(cfg);
}) as EventListener);

canvas.addEventListener(
  "pointerdown",
  () => {
    warmSfx();
  },
  { once: true },
);

document.addEventListener("visibilitychange", () => {
  visible = document.visibilityState === "visible";
});

bubble.addEventListener("click", () => {
  if (!voiceChat.isBusy) hideBubble();
});

window.addEventListener("beforeunload", () => {
  voiceChat.dispose();
  releaseMic();
});

// ── 光标：全屏视线 + 靠近检测 ─────────────────────

function onCursor(x: number, y: number, now: number) {
  handles.cursorX = x;
  handles.cursorY = y;
  handles.cursorAt = now;

  const L = renderer.layout;
  if (L.size <= 0) return;
  const d = Math.hypot(x - L.cx, y - L.cy);
  const edge = L.size * 0.5;
  if (d < edge + 70) {
    if (!cursorNear) {
      cursorNear = true;
      if (now - lastNoticeAt > 8000) {
        lastNoticeAt = now;
        if (fsm.state === "sleep") fsm.wake();
        else if (fsm.state === "idle") fsm.act("notice");
      }
    }
  } else if (d > edge + 170) {
    cursorNear = false;
  }
}

async function bootEvents() {
  if (!isTauri) {
    window.addEventListener("keydown", (e) => {
      if (e.key.toLowerCase() === "p") {
        void applyMode(mode === "work" ? "play" : "work");
      }
    });
    return;
  }
  await tListen<{ mode: Mode }>("mode-changed", (p) => {
    void applyMode(p.mode);
  });
  await tListen("tray-toggle", async () => {
    const next: Mode = mode === "work" ? "play" : "work";
    await tInvoke("set_mode", { mode: next });
    await applyMode(next);
  });
  await tListen("config-changed", () => {
    void loadConfigAsync().then((c) => {
      cfg = c;
      applyAudioSettings(cfg);
    });
  });
  await tListen<{ x: number; y: number }>("cursor-moved", (p) => {
    onCursor(p.x, p.y, performance.now());
  });
}

canvas.addEventListener("pointermove", (e) => {
  onCursor(e.clientX, e.clientY, performance.now());
});

function loop(now: number) {
  requestAnimationFrame(loop);
  if (!visible) return;
  if (now - lastFrame < renderer.frameIntervalMs() - 1) return;
  lastFrame = now;

  fsm.sleepAfterMs = cfg.sleepAfterMin * 60_000;
  fsm.tick(now);
  updateDrag(handles, fsm, now);
  behavior.update(now);

  renderer.draw({
    cfg,
    state: fsm.state,
    time: now,
    playMode: mode === "play",
    cursorX: handles.cursorX,
    cursorY: handles.cursorY,
    cursorAt: handles.cursorAt,
    audioLevel: fsm.getAudioLevel(now),
    micLevel: fsm.getMicLevel(now),
    dragging: handles.dragging,
    dragVx: handles.dragVx,
    dragVy: handles.dragVy,
    press: getPress(handles, now),
    drowsy: fsm.drowsiness(now),
  });

  if (now - regionsCheckAt > 150) {
    regionsCheckAt = now;
    syncHitRegions();
  }
}

if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).__pet = {
    fsm,
    renderer,
    PetRenderer,
    handles,
    voiceChat,
    setMode: (m: Mode) => void applyMode(m),
    get cfg() {
      return cfg;
    },
    setCfg: (patch: Partial<PetConfig>) => {
      cfg = { ...cfg, ...patch };
    },
  };
}

syncTalkBtn();
syncChatBtn();
setHud();
fsm.wake();
renderer.playIntro();
void bootEvents();
// 热重载 / 旧进程：套用默认陪玩尺寸（含 27″4K 自动放大）
void tInvoke("apply_default_main_size");
requestAnimationFrame(loop);
