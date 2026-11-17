/**
 * 学我说话玩具模式：开关打开后持续听；
 * 检测到人声 → 录一段 → 变声回放；非人声/安静时不反应。
 * 采集与人声检测在 audio/vad.ts，这里只负责变声回放。
 */
import { resumeAudioContext } from "../audio/context";
import {
  finishUtteranceNow,
  isUtteranceInProgress,
  pause,
  releaseCapture,
  resume,
  startCapture,
  stopCapture,
} from "../audio/vad";

export type MimicProgress = (level: number) => void;

export type EchoToyHandlers = {
  /** 正在听孩子说话（开始一段语音） */
  onHearing?: () => void;
  /** 正在变声复述 */
  onSpeaking?: (progress: number) => void;
  /** 回到安静监听 */
  onIdle?: () => void;
  /** 麦克风权限失败等 */
  onError?: (message: string) => void;
  /** 取当前变声调 */
  getPitch?: () => number;
  /** 复读音量 0~1 */
  getVolume?: () => number;
};

let running = false;
let handlers: EchoToyHandlers = {};
let lastPlay: Promise<void> = Promise.resolve();

function amplify(data: Float32Array, targetPeak = 0.85): Float32Array {
  let max = 0;
  for (let i = 0; i < data.length; i++) {
    const v = Math.abs(data[i]!);
    if (v > max) max = v;
  }
  if (max < 0.0008) return data;
  const gain = Math.min(12, targetPeak / max);
  if (gain <= 1.05) return data;
  const out = new Float32Array(data.length);
  for (let i = 0; i < data.length; i++) {
    out[i] = Math.max(-1, Math.min(1, data[i]! * gain));
  }
  return out;
}

async function playBuffer(
  data: Float32Array,
  rate0: number,
  pitch: number,
  onProgress?: MimicProgress,
): Promise<void> {
  const ctx = await resumeAudioContext();
  const audio = ctx.createBuffer(1, data.length, rate0);
  audio.copyToChannel(data, 0);

  const rate = Math.min(2, Math.max(1.05, pitch));
  const src = ctx.createBufferSource();
  src.buffer = audio;
  src.playbackRate.value = rate;

  const gain = ctx.createGain();
  const vol = Math.min(1, Math.max(0, handlers.getVolume?.() ?? 1));
  gain.gain.value = 1.15 * vol;
  src.connect(gain);
  gain.connect(ctx.destination);

  const durationMs = (audio.duration * 1000) / rate;
  const started = performance.now();
  let raf = 0;
  const pulse = () => {
    const t = (performance.now() - started) / durationMs;
    if (t < 1) {
      onProgress?.(0.25 + Math.abs(Math.sin(t * Math.PI * 10)) * 0.7);
      raf = requestAnimationFrame(pulse);
    } else {
      onProgress?.(0);
    }
  };
  raf = requestAnimationFrame(pulse);

  await new Promise<void>((resolve) => {
    src.onended = () => {
      cancelAnimationFrame(raf);
      onProgress?.(0);
      resolve();
    };
    src.start();
  });
}

async function echoBack(raw: Float32Array, rate: number): Promise<void> {
  handlers.onSpeaking?.(0.2);
  try {
    const data = amplify(raw);
    const pitch = handlers.getPitch?.() ?? 1.45;
    await playBuffer(data, rate, pitch, (p) => handlers.onSpeaking?.(p));
  } finally {
    resume();
    if (running) handlers.onIdle?.();
  }
}

export function isEchoToyOn(): boolean {
  return running;
}

export async function startEchoToy(h: EchoToyHandlers = {}): Promise<void> {
  if (running) {
    handlers = h;
    return;
  }
  handlers = h;
  await startCapture({
    onSpeechStart: () => handlers.onHearing?.(),
    onRejected: () => handlers.onIdle?.(),
    onUtterance: (raw, rate) => {
      // 回放期间不收音，回放结束后 echoBack 里 resume
      pause();
      lastPlay = echoBack(raw, rate);
    },
  });
  running = true;
  handlers.onIdle?.();
}

export async function stopEchoToy(): Promise<void> {
  running = false;
  stopCapture();
  handlers.onIdle?.();
}

/** @deprecated 保留给旧调用；新逻辑请用 startEchoToy */
export async function startMimicRecord(): Promise<void> {
  await startEchoToy();
}

/** @deprecated */
export async function stopAndPlayMimic(
  pitch = 1.45,
  onProgress?: MimicProgress,
): Promise<boolean> {
  if (!isUtteranceInProgress()) {
    onProgress?.(0);
    return false;
  }
  handlers = {
    ...handlers,
    getPitch: () => pitch,
    onSpeaking: onProgress,
  };
  finishUtteranceNow();
  await lastPlay;
  return true;
}

export function releaseMic() {
  running = false;
  releaseCapture();
  handlers.onIdle?.();
}
