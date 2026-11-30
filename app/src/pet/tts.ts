/** 分句朗读只使用 Web Speech 明确标记为本机的中文语音。 */
const VOICE_WAIT_MS = 1500;
const NO_VOICE = "请在 Windows 语音设置中安装中文语音后重试。";
const PLAY_FAILED = "朗读失败，请检查声音输出设备后重试。";
class SpeechError extends Error {}

export interface SystemVoiceInfo {
  name: string;
  lang: string;
  isChinese: boolean;
  isDefault: boolean;
  local: boolean;
}

function systemSynth(): SpeechSynthesis | undefined {
  return typeof window === "undefined" ? undefined : window.speechSynthesis;
}

function localChineseVoices(synth: SpeechSynthesis): SpeechSynthesisVoice[] {
  return synth.getVoices().filter((v) => v.localService === true && /^(zh|cmn|yue)(?:[-_]|$)/i.test(v.lang));
}

function preferredVoice(voices: SpeechSynthesisVoice[], name?: string): SpeechSynthesisVoice | undefined {
  const want = name?.trim().toLowerCase();
  if (want) {
    const hit = voices.find((v) => v.name.toLowerCase() === want || v.voiceURI.toLowerCase() === want)
      ?? voices.find((v) => v.name.toLowerCase().includes(want));
    if (hit) return hit;
  }
  return voices.find((v) => /^zh[-_]CN$/i.test(v.lang)) ?? voices[0];
}

export function pickSystemVoice(name?: string): SpeechSynthesisVoice | undefined {
  const synth = systemSynth();
  return synth && preferredVoice(localChineseVoices(synth), name);
}

async function loadVoices(synth: SpeechSynthesis, signal?: AbortSignal): Promise<SpeechSynthesisVoice[]> {
  const voices = localChineseVoices(synth);
  if (voices.length || signal?.aborted) return voices;

  // 列表可能分批到达，先出现在线音色时仍要等本机语音。
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      window.clearTimeout(timer);
      synth.removeEventListener?.("voiceschanged", changed);
      signal?.removeEventListener("abort", abort);
    };
    const abort = () => { cleanup(); resolve([]); };
    const check = (last: boolean) => {
      try {
        const available = localChineseVoices(synth);
        if (available.length || last) {
          cleanup();
          resolve(available);
        }
      } catch (err) {
        cleanup();
        reject(err);
      }
    };
    const changed = () => check(false);
    const timer = window.setTimeout(() => check(true), VOICE_WAIT_MS);
    synth.addEventListener?.("voiceschanged", changed);
    signal?.addEventListener("abort", abort, { once: true });
  });
}

export async function listSystemVoices(): Promise<SystemVoiceInfo[]> {
  const synth = systemSynth();
  if (!synth) return [];
  return (await loadVoices(synth)).map((v) => ({
    name: v.name, lang: v.lang, isChinese: true, isDefault: v.default, local: true,
  }));
}

export function warmVoices(): void {
  systemSynth()?.getVoices();
}

export interface TtsQueueOptions {
  rate: number;
  pitch: number;
  volume: number;
}

async function speakSystem(
  text: string, opts: TtsQueueOptions, signal: AbortSignal, onLevel?: (v: number) => void,
): Promise<void> {
  const synth = systemSynth();
  if (!synth || typeof SpeechSynthesisUtterance === "undefined") {
    throw new SpeechError("系统朗读不可用，请更新 WebView2 后重试。");
  }
  const voice = preferredVoice(await loadVoices(synth, signal));
  if (signal.aborted) return;
  if (!voice) throw new SpeechError(NO_VOICE);

  const u = new SpeechSynthesisUtterance(text);
  u.voice = voice;
  u.lang = voice.lang;
  u.rate = opts.rate;
  u.pitch = opts.pitch;
  u.volume = opts.volume;

  let kick = 0;
  const started = performance.now();
  u.onboundary = () => { kick = 1; };
  const levelTimer = window.setInterval(() => {
    const t = (performance.now() - started) / 1000;
    kick *= 0.82;
    onLevel?.(0.28 + 0.3 * Math.abs(Math.sin(t * 9)) + kick * 0.4);
  }, 33);
  let watchdog = 0;
  let stop: () => void = () => {};
  try {
    await new Promise<void>((resolve, reject) => {
      u.onend = () => resolve();
      u.onerror = () => reject(new SpeechError(PLAY_FAILED));
      // 部分系统不会在 cancel 后派发 end；先结算，忽略迟到的事件。
      stop = () => { resolve(); synth.cancel(); };
      signal.addEventListener("abort", stop, { once: true });
      watchdog = window.setTimeout(() => {
        reject(new SpeechError("朗读超时，请检查系统语音后重试。"));
        synth.cancel();
      }, 5000 + text.length * 600);
      synth.speak(u);
    });
  } finally {
    signal.removeEventListener("abort", stop);
    window.clearTimeout(watchdog);
    window.clearInterval(levelTimer);
    u.onend = u.onerror = u.onboundary = null;
  }
}

/** 旧入口保留覆盖上一句和音量回调的行为，无法朗读时 reject 中文错误。 */
let legacySpeech: AbortController | undefined;
export async function speakText(text: string, onBoundary?: (progress: number) => void): Promise<void> {
  legacySpeech?.abort();
  const current = new AbortController();
  legacySpeech = current;
  try {
    if (text.trim()) await speakSystem(text, { rate: 1.05, pitch: 1.15, volume: 1 }, current.signal, onBoundary);
  } catch (err) {
    if (!current.signal.aborted) throw err instanceof SpeechError ? err : new SpeechError(PLAY_FAILED);
  } finally {
    if (legacySpeech === current) legacySpeech = undefined;
    onBoundary?.(0);
  }
}

export class TtsQueue {
  private opts: TtsQueueOptions = { rate: 1, pitch: 1.15, volume: 1 };
  private items: string[] = [];
  private current: AbortController | null = null;
  private running = false;
  private waiters: Array<() => void> = [];
  private levelCbs = new Set<(v: number) => void>();
  private startCbs = new Set<() => void>();
  private endCbs = new Set<() => void>();
  private errorCbs = new Set<(message: string) => void>();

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
  onError(cb: (message: string) => void): () => void {
    this.errorCbs.add(cb);
    return () => this.errorCbs.delete(cb);
  }

  get busy(): boolean {
    return this.running || this.items.length > 0;
  }

  enqueue(sentence: string): void {
    const text = sentence.trim();
    if (!text) return;
    this.items.push(text);
    if (!this.running) void this.run();
  }

  cancel(): void {
    this.items = [];
    this.current?.abort();
  }

  whenIdle(): Promise<void> {
    if (!this.busy) return Promise.resolve();
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  private emitLevel(v: number) {
    for (const cb of this.levelCbs) cb(v);
  }

  private async run(): Promise<void> {
    this.running = true;
    try {
      for (const cb of this.startCbs) cb();
      while (this.items.length > 0) {
        const text = this.items.shift()!;
        const current = new AbortController();
        this.current = current;
        try {
          await speakSystem(text, this.opts, current.signal, (v) => this.emitLevel(v));
        } catch (err) {
          if (current.signal.aborted) continue;
          this.items = [];
          const message = err instanceof SpeechError ? err.message : PLAY_FAILED;
          if (!this.errorCbs.size) console.warn(message);
          for (const cb of this.errorCbs) cb(message);
        }
      }
    } finally {
      this.current = null;
      this.running = false;
      const waiters = this.waiters.splice(0);
      this.emitLevel(0);
      for (const cb of this.endCbs) cb();
      for (const resolve of waiters) resolve();
    }
  }
}
