/**
 * 朗读：Web Speech（系统语音）+ 供应商 TTS（base64 mp3 → WebAudio）。
 * - speakText / warmVoices：旧接口，保持不变。
 * - TtsQueue：按句排队朗读，可取消、可等待空闲，并提供 0~1 的说话音量。
 */
import { base64ToBytes } from "../audio/wav";
import { getAudioContext, resumeAudioContext } from "../audio/context";
import { synthesizeSpeech } from "../llm/client";

/* ---------- 系统语音 ---------- */

/** 优先级从高到低；都没有再退回任意中文语音 */
const PREFERRED_VOICES: readonly RegExp[] = [
  /xiaoxiao/i,
  /xiaoyi/i,
  /yunxi/i,
  /huihui/i,
  /yaoyao/i,
  /hanhan|zhiwei|yunyang|yunxia|kangkang|tracy|danny/i,
];

export interface SystemVoiceInfo {
  name: string;
  lang: string;
  isChinese: boolean;
  isDefault: boolean;
  local: boolean;
}

function hasSpeech(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

function isZh(v: SpeechSynthesisVoice): boolean {
  return v.lang.toLowerCase().startsWith("zh") || /chinese|中文|普通话/i.test(v.name);
}

export function pickSystemVoice(name?: string): SpeechSynthesisVoice | undefined {
  if (!hasSpeech()) return undefined;
  const voices = window.speechSynthesis.getVoices();
  if (voices.length === 0) return undefined;

  const want = name?.trim().toLowerCase();
  if (want) {
    const hit =
      voices.find((v) => v.name.toLowerCase() === want || v.voiceURI.toLowerCase() === want) ??
      voices.find((v) => v.name.toLowerCase().includes(want));
    if (hit) return hit;
  }

  const zh = voices.filter(isZh);
  for (const re of PREFERRED_VOICES) {
    const hit = zh.find((v) => re.test(v.name));
    if (hit) return hit;
  }
  return zh.find((v) => v.lang.toLowerCase().replace("_", "-") === "zh-cn") ?? zh[0];
}

/** 列出系统语音（中文排前面）；语音列表是异步加载的，必要时最多等 1.5 秒。 */
export async function listSystemVoices(): Promise<SystemVoiceInfo[]> {
  if (!hasSpeech()) return [];
  const synth = window.speechSynthesis;
  let voices = synth.getVoices();
  if (voices.length === 0) {
    await new Promise<void>((resolve) => {
      const done = () => {
        synth.removeEventListener("voiceschanged", done);
        resolve();
      };
      synth.addEventListener("voiceschanged", done);
      window.setTimeout(done, 1500);
    });
    voices = synth.getVoices();
  }
  return voices
    .map((v) => ({
      name: v.name,
      lang: v.lang,
      isChinese: isZh(v),
      isDefault: v.default,
      local: v.localService,
    }))
    .sort((a, b) => Number(b.isChinese) - Number(a.isChinese));
}

/** Browser / WebView2 speech — uses Windows 已安装中文语音。 */
export function speakText(
  text: string,
  onBoundary?: (progress: number) => void,
): Promise<void> {
  return new Promise((resolve) => {
    if (!hasSpeech()) {
      resolve();
      return;
    }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "zh-CN";
    u.rate = 1.05;
    u.pitch = 1.15;

    const zh = pickSystemVoice();
    if (zh) u.voice = zh;

    const started = performance.now();
    const approxMs = Math.max(1200, text.length * 220);
    let raf = 0;
    const pulse = () => {
      const p = Math.min(1, (performance.now() - started) / approxMs);
      onBoundary?.(0.35 + Math.abs(Math.sin(p * Math.PI * 8)) * 0.55);
      if (p < 1) raf = requestAnimationFrame(pulse);
    };
    raf = requestAnimationFrame(pulse);

    u.onend = () => {
      cancelAnimationFrame(raf);
      onBoundary?.(0);
      resolve();
    };
    u.onerror = () => {
      cancelAnimationFrame(raf);
      onBoundary?.(0);
      resolve();
    };
    window.speechSynthesis.speak(u);
  });
}

/** Chrome/Edge often load voices async. */
export function warmVoices() {
  if (!hasSpeech()) return;
  window.speechSynthesis.getVoices();
  window.speechSynthesis.onvoiceschanged = () => {
    window.speechSynthesis.getVoices();
  };
}

/* ---------- 分句队列 ---------- */

export interface TtsQueueOptions {
  mode: "system" | "provider";
  /** 系统语音名（可模糊匹配）；空 = 自动选中文语音 */
  voiceName: string;
  rate: number;
  pitch: number;
  volume: number;
}

interface Item {
  text: string;
  mode: "system" | "provider";
  cancelled: boolean;
  audio: Promise<AudioBuffer | null> | null;
  /** cancel 时立即 resolve，避免一直等网络合成 */
  cancelSignal: Promise<null>;
  fireCancel: () => void;
}

function cancelItem(it: Item) {
  it.cancelled = true;
  it.fireCancel();
}

interface Playing {
  stop: () => void;
}

const LEVEL_INTERVAL_MS = 33;

export class TtsQueue {
  private opts: TtsQueueOptions = {
    mode: "system",
    voiceName: "",
    rate: 1,
    pitch: 1.15,
    volume: 1,
  };
  private items: Item[] = [];
  private current: Item | null = null;
  private playing: Playing | null = null;
  private running = false;
  private waiters: Array<() => void> = [];
  private levelCbs = new Set<(v: number) => void>();
  private startCbs = new Set<() => void>();
  private endCbs = new Set<() => void>();
  private levelTimer = 0;

  constructor(options: Partial<TtsQueueOptions> = {}) {
    this.setOptions(options);
  }

  setOptions(patch: Partial<TtsQueueOptions>): void {
    this.opts = { ...this.opts, ...patch };
  }

  onLevel(cb: (v: number) => void): () => void {
    this.levelCbs.add(cb);
    return () => this.levelCbs.delete(cb);
  }
  onStart(cb: () => void): () => void {
    this.startCbs.add(cb);
    return () => this.startCbs.delete(cb);
  }
  onEnd(cb: () => void): () => void {
    this.endCbs.add(cb);
    return () => this.endCbs.delete(cb);
  }

  get busy(): boolean {
    return this.running || this.items.length > 0;
  }

  enqueue(sentence: string): void {
    const text = sentence.trim();
    if (!text) return;
    let fire: () => void = () => {};
    const cancelSignal = new Promise<null>((resolve) => {
      fire = () => resolve(null);
    });
    const item: Item = {
      text,
      mode: this.opts.mode,
      cancelled: false,
      audio: null,
      cancelSignal,
      fireCancel: fire,
    };
    // 供应商模式：入队即开始合成，当前句播放时下一句已经在路上
    if (item.mode === "provider") item.audio = this.fetchAudio(item);
    this.items.push(item);
    if (!this.running) void this.run();
  }

  /** 停止当前朗读并清空队列。 */
  cancel(): void {
    for (const it of this.items) cancelItem(it);
    this.items = [];
    if (this.current) cancelItem(this.current);
    this.playing?.stop();
    if (hasSpeech()) window.speechSynthesis.cancel();
  }

  whenIdle(): Promise<void> {
    if (!this.busy) return Promise.resolve();
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  private emitLevel(v: number) {
    const x = Math.max(0, Math.min(1, v));
    for (const cb of this.levelCbs) cb(x);
  }

  private async run(): Promise<void> {
    this.running = true;
    for (const cb of this.startCbs) cb();
    try {
      while (this.items.length > 0) {
        const item = this.items.shift()!;
        this.current = item;
        try {
          await this.speak(item);
        } catch (e) {
          console.warn("朗读失败", e);
        }
        this.current = null;
        this.playing = null;
      }
    } finally {
      this.running = false;
      this.current = null;
      this.stopLevelTimer();
      this.emitLevel(0);
      for (const cb of this.endCbs) cb();
      const ws = this.waiters;
      this.waiters = [];
      for (const w of ws) w();
    }
  }

  private async speak(item: Item): Promise<void> {
    if (item.cancelled) return;
    if (item.mode === "provider" && item.audio) {
      const buf = await Promise.race([item.audio, item.cancelSignal]);
      if (item.cancelled) return;
      if (buf) {
        await this.playBuffer(item, buf);
        return;
      }
    }
    await this.speakSystem(item);
  }

  private async fetchAudio(item: Item): Promise<AudioBuffer | null> {
    try {
      const b64 = await synthesizeSpeech(item.text);
      if (item.cancelled) return null;
      const bytes = base64ToBytes(b64);
      const ab = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer;
      return await getAudioContext().decodeAudioData(ab);
    } catch (e) {
      console.warn("供应商语音合成失败，改用系统语音", e);
      return null;
    }
  }

  private startLevelTimer(sample: () => number) {
    this.stopLevelTimer();
    this.levelTimer = window.setInterval(() => this.emitLevel(sample()), LEVEL_INTERVAL_MS);
  }

  private stopLevelTimer() {
    if (this.levelTimer) {
      window.clearInterval(this.levelTimer);
      this.levelTimer = 0;
    }
  }

  private async playBuffer(item: Item, buffer: AudioBuffer): Promise<void> {
    const ctx = await resumeAudioContext();
    if (item.cancelled) return;

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    const gain = ctx.createGain();
    gain.gain.value = this.opts.volume;
    src.connect(analyser);
    analyser.connect(gain);
    gain.connect(ctx.destination);

    const data = new Uint8Array(analyser.fftSize);
    let smooth = 0;
    this.startLevelTimer(() => {
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) {
        const v = (data[i]! - 128) / 128;
        sum += v * v;
      }
      const raw = Math.min(1, Math.sqrt(sum / data.length) * 4);
      smooth = raw > smooth ? raw : smooth * 0.8 + raw * 0.2;
      return smooth;
    });

    await new Promise<void>((resolve) => {
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        this.stopLevelTimer();
        try {
          src.disconnect();
          analyser.disconnect();
          gain.disconnect();
        } catch {
          /* ignore */
        }
        resolve();
      };
      this.playing = {
        stop: () => {
          try {
            src.stop();
          } catch {
            /* 还没 start */
          }
          done();
        },
      };
      src.onended = done;
      src.start();
    });
  }

  private speakSystem(item: Item): Promise<void> {
    return new Promise((resolve) => {
      if (!hasSpeech()) {
        resolve();
        return;
      }
      const synth = window.speechSynthesis;
      const u = new SpeechSynthesisUtterance(item.text);
      u.lang = "zh-CN";
      u.rate = this.opts.rate;
      u.pitch = this.opts.pitch;
      u.volume = this.opts.volume;
      const voice = pickSystemVoice(this.opts.voiceName);
      if (voice) {
        u.voice = voice;
        u.lang = voice.lang || "zh-CN";
      }

      // 没有真实音量可取：基线起伏 + 词边界时顶一下
      let kick = 0;
      const t0 = performance.now();
      u.onboundary = () => {
        kick = 1;
      };
      this.startLevelTimer(() => {
        const t = (performance.now() - t0) / 1000;
        kick *= 0.82;
        const base = 0.28 + 0.3 * Math.abs(Math.sin(t * 9));
        return Math.min(1, base + kick * 0.4);
      });

      let finished = false;
      let watchdog = 0;
      const done = () => {
        if (finished) return;
        finished = true;
        window.clearTimeout(watchdog);
        this.stopLevelTimer();
        resolve();
      };
      // 个别引擎会吞掉 onend，兜底超时
      watchdog = window.setTimeout(() => {
        synth.cancel();
        done();
      }, 5000 + item.text.length * 600);

      this.playing = {
        stop: () => {
          synth.cancel();
          done();
        },
      };
      u.onend = done;
      u.onerror = done;
      synth.speak(u);
    });
  }
}
