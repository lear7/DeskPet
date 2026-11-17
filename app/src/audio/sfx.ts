/**
 * 交互小音效：纯 WebAudio 合成，短、轻、不刺耳。
 * 不依赖外部音频文件。
 */
import type { PetAction } from "../pet/fsm";
import { getAudioContext, resumeAudioContext } from "./context";

let enabled = true;
/** 用户可调音量 0~1，乘到总线增益上 */
let volume = 0.85;
/** 总线基础增益：原先 0.22 偏轻，默认听感大约提到 3 倍左右 */
const MASTER_BASE = 0.62;
let master: GainNode | null = null;
let lastPlayAt = 0;
const MIN_GAP_MS = 28;

export function setSfxEnabled(on: boolean) {
  enabled = on;
}

export function isSfxEnabled() {
  return enabled;
}

export function setSfxVolume(v: number) {
  volume = Math.min(1, Math.max(0, Number.isFinite(v) ? v : volume));
  if (master) master.gain.value = MASTER_BASE * volume;
}

export function getSfxVolume() {
  return volume;
}

function bus(): GainNode | null {
  try {
    const ctx = getAudioContext();
    if (!master || master.context !== ctx) {
      master = ctx.createGain();
      master.gain.value = MASTER_BASE * volume;
      master.connect(ctx.destination);
    }
    return master;
  } catch {
    return null;
  }
}

type Tone = {
  freq: number;
  dur: number;
  type?: OscillatorType;
  vol?: number;
  slide?: number;
  delay?: number;
};

function beep(tones: Tone[]) {
  if (!enabled) return;
  const now = performance.now();
  if (now - lastPlayAt < MIN_GAP_MS) return;
  lastPlayAt = now;

  void resumeAudioContext().then((ctx) => {
    const out = bus();
    if (!out) return;
    const t0 = ctx.currentTime;

    for (const tone of tones) {
      const start = t0 + (tone.delay ?? 0);
      const dur = Math.max(0.02, tone.dur);
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = tone.type ?? "sine";
      osc.frequency.setValueAtTime(tone.freq, start);
      if (tone.slide) {
        osc.frequency.exponentialRampToValueAtTime(
          Math.max(40, tone.freq * tone.slide),
          start + dur,
        );
      }
      const peak = Math.min(1, tone.vol ?? 0.55);
      g.gain.setValueAtTime(0.0001, start);
      g.gain.exponentialRampToValueAtTime(peak, start + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(g);
      g.connect(out);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    }
  });
}

/** 点击 / 果冻 */
function tap() {
  beep([
    { freq: 720, dur: 0.05, type: "triangle", vol: 0.4 },
    { freq: 980, dur: 0.06, type: "sine", vol: 0.28, delay: 0.02 },
  ]);
}

/** 摸头爱心 */
function softChime() {
  beep([
    { freq: 523, dur: 0.08, type: "sine", vol: 0.32 },
    { freq: 784, dur: 0.1, type: "sine", vol: 0.28, delay: 0.04 },
  ]);
}

/** 落地 / 弹跳 */
function bounce() {
  beep([
    { freq: 280, dur: 0.07, type: "triangle", vol: 0.35, slide: 0.55 },
    { freq: 420, dur: 0.05, type: "sine", vol: 0.22, delay: 0.04 },
  ]);
}

/** 醒来 / 注意 */
function pop() {
  beep([
    { freq: 640, dur: 0.045, type: "sine", vol: 0.3, slide: 1.35 },
  ]);
}

/** 晕 / 叹气 */
function dizzy() {
  beep([
    { freq: 360, dur: 0.12, type: "triangle", vol: 0.22, slide: 0.55 },
    { freq: 300, dur: 0.1, type: "sine", vol: 0.16, delay: 0.06, slide: 0.7 },
  ]);
}

/** 庆祝小琶音 */
function sparkle() {
  beep([
    { freq: 660, dur: 0.05, type: "sine", vol: 0.26 },
    { freq: 880, dur: 0.05, type: "sine", vol: 0.24, delay: 0.05 },
    { freq: 1175, dur: 0.07, type: "sine", vol: 0.22, delay: 0.1 },
  ]);
}

/** 转圈轻扫 */
function whoosh() {
  beep([
    { freq: 480, dur: 0.1, type: "triangle", vol: 0.18, slide: 1.6 },
  ]);
}

/** 打哈欠 / 瞌睡 */
function softSigh() {
  beep([
    { freq: 220, dur: 0.16, type: "sine", vol: 0.12, slide: 0.65 },
  ]);
}

/** 用户第一次交互时调用，解锁 AudioContext */
export function warmSfx() {
  void resumeAudioContext();
}

export function playActionSfx(action: PetAction) {
  switch (action) {
    case "jelly":
    case "hop":
    case "giggle":
    case "bang":
      tap();
      break;
    case "bighop":
    case "boing":
    case "land":
      bounce();
      break;
    case "hearts":
      softChime();
      break;
    case "wake":
    case "notice":
    case "pop":
    case "question":
      pop();
      break;
    case "sparkle":
    case "celebrate":
      sparkle();
      break;
    case "spin":
    case "flip":
      whoosh();
      break;
    case "sweat":
    case "sigh":
      dizzy();
      break;
    case "yawn":
    case "doze":
      softSigh();
      break;
    default:
      break;
  }
}
