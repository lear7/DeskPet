/**
 * 通用麦克风采集 + 人声检测（VAD）引擎。
 * 从 mimic.ts 抽出，阈值与人声启发式保持原样；学说话玩具和语音对话共用。
 *
 * 模块级单例：同一时刻只有一个使用者（后一次 startCapture 会替换前一次的回调）。
 */
import { getAudioContext, resumeAudioContext } from "./context";

export interface CapturedAudio {
  samples: Float32Array;
  sampleRate: number;
}

export interface CaptureOptions {
  /** 自动检测说话并切段；false 时只能用 beginManual/endManual 手动录 */
  auto?: boolean;
  /** 检测到一段语音开始 */
  onSpeechStart?: () => void;
  /** 一段通过人声过滤的完整话语 */
  onUtterance?: (samples: Float32Array, sampleRate: number) => void;
  /** 一段声音结束但被判定为太短/非人声而丢弃 */
  onRejected?: () => void;
  /** 当前帧音量 0~1（暂停时不回调） */
  onLevel?: (level: number) => void;
  /** 句尾静音多久算说完 */
  endSilenceMs?: number;
  /** 单段最长时长，到点强制切 */
  maxUtteranceMs?: number;
  /** 开口前多保留一点（避免吃掉第一个字），默认 0 */
  preRollMs?: number;
}

const SPEECH_ON = 0.016;
const SPEECH_OFF = 0.008;
const START_HOLD_MS = 70;
const END_SILENCE_MS = 480;
const MIN_UTTER_MS = 180;
const MAX_UTTER_MS = 4500;
const COOLDOWN_MS = 220;
/** 手动录音上限，防止忘了松手 */
const MAX_MANUAL_MS = 30000;
/** 整段里至少要有这么多「像人声」的时长才放行 */
const MIN_VOICE_MS = 60;
/** 开始录音：帧级人声软门槛（够响且不太像噪声即可） */
const FRAME_VOICE_SCORE = 0.22;
/** 整段：达到这个平均分直接放行 */
const UTTER_VOICE_SCORE = 0.2;
/** 低于这个且又像噪声才丢掉（宁可多听，少漏听） */
const UTTER_REJECT_SCORE = 0.1;
/** rms → 0~1 电平的放大系数 */
const LEVEL_GAIN = 6;

let mediaStream: MediaStream | null = null;
let sourceNode: MediaStreamAudioSourceNode | null = null;
let processor: ScriptProcessorNode | null = null;
let silentGain: GainNode | null = null;

// 未传 owner 的旧接口属于复读玩具。旧回放的 resume 不能恢复通话的麦克风。
let owner: symbol | undefined;
let captureSeq = 0;
let running = false;
let paused = false;
let capturing = false;
let manual = false;
let manualMs = 0;
let samples: Float32Array[] = [];
let preRoll: Float32Array[] = [];
let preRollFrames = 0;
let sampleRate = 48000;
let peak = 0;
let speechHoldMs = 0;
let silenceHoldMs = 0;
let utterStartMs = 0;
let cooldownUntil = 0;
let voiceMs = 0;
let voiceScoreSum = 0;
let voiceScoreN = 0;
let opts: CaptureOptions = {};

async function ensureMic(): Promise<MediaStream> {
  if (mediaStream && mediaStream.active) return mediaStream;
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("当前环境无法使用麦克风");
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        // 回放时减少把自己的声音再录进去
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
      video: false,
    });
  } catch (e) {
    const name = (e as { name?: string })?.name;
    if (name === "NotAllowedError" || name === "SecurityError") {
      throw new Error("没有麦克风权限，请在系统设置里允许使用麦克风");
    }
    if (name === "NotFoundError" || name === "OverconstrainedError") {
      throw new Error("没有找到可用的麦克风");
    }
    throw new Error("打不开麦克风");
  }
}

function teardownGraph() {
  try {
    if (processor) processor.onaudioprocess = null;
    processor?.disconnect();
  } catch {
    /* ignore */
  }
  try {
    sourceNode?.disconnect();
  } catch {
    /* ignore */
  }
  try {
    silentGain?.disconnect();
  } catch {
    /* ignore */
  }
  processor = null;
  sourceNode = null;
  silentGain = null;
}

function rms(input: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < input.length; i++) {
    const v = input[i]!;
    sum += v * v;
  }
  return Math.sqrt(sum / Math.max(1, input.length));
}

/** 过零率：人声通常中等，敲击/噪声偏高，低频轰鸣偏低 */
function zeroCrossingRate(input: Float32Array): number {
  let zc = 0;
  let prev = input[0] ?? 0;
  for (let i = 1; i < input.length; i++) {
    const cur = input[i]!;
    if ((prev >= 0 && cur < 0) || (prev < 0 && cur >= 0)) zc++;
    prev = cur;
  }
  return zc / Math.max(1, input.length - 1);
}

/**
 * 简易自相关找基频：人声 F0 大约 70~600Hz（含小朋友尖声）。
 * 返回归一化相关峰；找不到则 0。
 */
function voicedPitchScore(input: Float32Array, rate: number): number {
  const n = input.length;
  if (n < 64) return 0;

  let mean = 0;
  for (let i = 0; i < n; i++) mean += input[i]!;
  mean /= n;

  let energy = 0;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = input[i]! - mean;
    x[i] = v;
    energy += v * v;
  }
  if (energy < 1e-8) return 0;

  const minF = 70;
  const maxF = 600;
  const minLag = Math.max(2, Math.floor(rate / maxF));
  const maxLag = Math.min(n - 2, Math.floor(rate / minF));
  if (maxLag <= minLag) return 0;

  // 隔点取样，既快又够用
  let best = 0;
  for (let lag = minLag; lag <= maxLag; lag += 2) {
    let corr = 0;
    const lim = n - lag;
    for (let i = 0; i < lim; i += 2) {
      corr += x[i]! * x[i + lag]!;
    }
    corr = (corr * 2) / energy;
    if (corr > best) best = corr;
  }
  // 门槛放宽：小声说话相关峰也常只有 0.15~0.25
  return Math.max(0, Math.min(1, (best - 0.12) / 0.4));
}

/** 人声频带能量比：用简单差分近似高通后，再估中频占比。 */
function bandBalanceScore(input: Float32Array): number {
  let total = 0;
  let midish = 0;
  let prev = 0;
  for (let i = 0; i < input.length; i++) {
    const s = input[i]!;
    const hp = s - prev;
    prev = s;
    total += s * s;
    midish += hp * hp;
  }
  if (total < 1e-10) return 0;
  const ratio = midish / total;
  // 更宽的可接受区，避免小声/远讲被砍
  if (ratio < 0.04 || ratio > 0.98) return 0;
  if (ratio >= 0.1 && ratio <= 0.88) return 1;
  if (ratio < 0.1) return (ratio - 0.04) / 0.06;
  return (0.98 - ratio) / 0.1;
}

/** 明显噪声帧：极高过零（摩擦/敲击）或极低频轰鸣 */
function isClearlyNoiseFrame(input: Float32Array): boolean {
  const zcr = zeroCrossingRate(input);
  if (zcr > 0.45) return true;
  if (zcr < 0.003 && bandBalanceScore(input) < 0.15) return true;
  return false;
}

/**
 * 综合人声像似度 0~1。
 * 偏灵敏：ZCR/频带正常就能拿分，基频是加分项不是硬门槛。
 */
function voiceScore(input: Float32Array, rate: number): number {
  const level = rms(input);
  if (level < SPEECH_OFF * 0.35) return 0;
  if (isClearlyNoiseFrame(input)) return 0;

  const zcr = zeroCrossingRate(input);
  let zcrScore = 0;
  if (zcr >= 0.008 && zcr <= 0.32) {
    zcrScore = 1;
  } else if (zcr > 0.003 && zcr < 0.008) {
    zcrScore = (zcr - 0.003) / 0.005;
  } else if (zcr > 0.32 && zcr < 0.45) {
    zcrScore = (0.45 - zcr) / 0.13;
  }

  const pitch = voicedPitchScore(input, rate);
  const band = bandBalanceScore(input);
  // 轻声说话常缺清晰基频，所以 ZCR+频带权重大一些
  const score = pitch * 0.35 + zcrScore * 0.4 + band * 0.25;
  // 音量够时给一点保底分，避免远一点就全灭
  const levelBoost = level >= SPEECH_ON ? 0.08 : 0;
  return Math.max(0, Math.min(1, score + levelBoost));
}

/**
 * 是否值得放行：默认偏放行。
 * 只有「几乎没有人声迹象 + 更像噪声」才丢掉。
 */
function utteranceLooksLikeVoice(
  data: Float32Array,
  rate: number,
  liveVoiceMs: number,
  liveAvgScore: number,
): boolean {
  if (liveAvgScore >= UTTER_VOICE_SCORE) return true;
  if (liveVoiceMs >= MIN_VOICE_MS && liveAvgScore >= UTTER_REJECT_SCORE) {
    return true;
  }

  const frame = Math.min(2048, Math.floor(rate * 0.04));
  if (data.length < frame) return liveAvgScore >= UTTER_REJECT_SCORE;

  let sum = 0;
  let n = 0;
  let noiseFrames = 0;
  const step = Math.max(frame, Math.floor(data.length / 10));
  for (let i = 0; i + frame <= data.length; i += step) {
    const slice = data.subarray(i, i + frame);
    if (isClearlyNoiseFrame(slice)) noiseFrames++;
    sum += voiceScore(slice, rate);
    n++;
  }
  if (n === 0) return false;
  const avg = sum / n;
  // 大半帧都是明显噪声 → 丢
  if (noiseFrames / n >= 0.6 && avg < UTTER_VOICE_SCORE) return false;
  // 其余：有一点人声分就放行
  return avg >= UTTER_REJECT_SCORE || liveVoiceMs >= MIN_VOICE_MS;
}

function mergeChunks(chunks: Float32Array[]): Float32Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const out = new Float32Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function resetUtterStats() {
  peak = 0;
  speechHoldMs = 0;
  silenceHoldMs = 0;
  voiceMs = 0;
  voiceScoreSum = 0;
  voiceScoreN = 0;
}

function resetAll() {
  capturing = false;
  manual = false;
  manualMs = 0;
  samples = [];
  preRoll = [];
  resetUtterStats();
}

function finishUtterance(): void {
  if (!capturing) return;
  capturing = false;
  const raw = mergeChunks(samples);
  samples = [];
  const capturedPeak = peak;
  const capturedVoiceMs = voiceMs;
  const avgScore = voiceScoreN > 0 ? voiceScoreSum / voiceScoreN : 0;
  resetUtterStats();

  const minSamples = Math.floor(sampleRate * (MIN_UTTER_MS / 1000));
  if (raw.length < minSamples || capturedPeak < 0.01) {
    opts.onRejected?.();
    return;
  }

  // 非人声：当作没听见
  if (!utteranceLooksLikeVoice(raw, sampleRate, capturedVoiceMs, avgScore)) {
    opts.onRejected?.();
    return;
  }

  opts.onUtterance?.(raw, sampleRate);
}

function onAudio(ev: AudioProcessingEvent) {
  if (!running) return;

  const input = ev.inputBuffer.getChannelData(0);
  const level = rms(input);
  const frameMs = (input.length / sampleRate) * 1000;

  // 按住说话：不做 VAD，整段录下来
  if (manual) {
    opts.onLevel?.(Math.min(1, level * LEVEL_GAIN));
    if (manualMs < MAX_MANUAL_MS) {
      samples.push(new Float32Array(input));
      manualMs += frameMs;
      if (level > peak) peak = level;
    }
    return;
  }

  if (paused) return;
  opts.onLevel?.(Math.min(1, level * LEVEL_GAIN));
  if (opts.auto === false) return;

  const now = performance.now();
  // 刚播完冷却，避免回授立刻再触发
  if (now < cooldownUntil) return;

  const score = voiceScore(input, sampleRate);
  const softVoice = score >= FRAME_VOICE_SCORE;
  // 够响且不是明显噪声，也允许开始（灵敏度优先）
  const loudOk = level >= SPEECH_ON * 1.35 && !isClearlyNoiseFrame(input);
  const canStart = softVoice || loudOk;

  if (!capturing) {
    if (preRollFrames > 0) {
      preRoll.push(new Float32Array(input));
      if (preRoll.length > preRollFrames) preRoll.shift();
    }
    if (level >= SPEECH_ON && canStart) {
      speechHoldMs += frameMs;
      if (speechHoldMs >= START_HOLD_MS) {
        capturing = true;
        utterStartMs = now;
        silenceHoldMs = 0;
        peak = level;
        voiceMs = softVoice ? frameMs : 0;
        voiceScoreSum = score;
        voiceScoreN = 1;
        // preRoll 里最后一帧就是当前帧
        samples = preRollFrames > 0 && preRoll.length > 0 ? preRoll : [new Float32Array(input)];
        preRoll = [];
        opts.onSpeechStart?.();
      }
    } else {
      speechHoldMs = 0;
    }
    return;
  }

  samples.push(new Float32Array(input));
  if (level > peak) peak = level;
  if (softVoice) {
    voiceMs += frameMs;
    voiceScoreSum += score;
    voiceScoreN += 1;
  } else if (level >= SPEECH_OFF && !isClearlyNoiseFrame(input)) {
    // 轻声/气音也累计，避免一整句被判成「无人声」
    voiceMs += frameMs * 0.5;
    voiceScoreSum += Math.max(score, 0.12);
    voiceScoreN += 1;
  }

  if (level < SPEECH_OFF) {
    silenceHoldMs += frameMs;
  } else {
    silenceHoldMs = 0;
  }

  const endSilence = opts.endSilenceMs ?? END_SILENCE_MS;
  const maxUtter = opts.maxUtteranceMs ?? MAX_UTTER_MS;
  if (silenceHoldMs >= endSilence || now - utterStartMs >= maxUtter) {
    finishUtterance();
  }
}

function applyOptions(o: CaptureOptions) {
  opts = o;
  preRollFrames =
    o.preRollMs && o.preRollMs > 0 ? Math.ceil((o.preRollMs / 1000) * (sampleRate / 2048)) : 0;
}

/** 开始采集（已在采集则只替换回调）。麦克风失败会抛出带中文提示的 Error。 */
export async function startCapture(o: CaptureOptions = {}, nextOwner?: symbol): Promise<void> {
  const seq = ++captureSeq;
  owner = nextOwner;
  resetAll();
  paused = false;
  cooldownUntil = 0;
  if (running) {
    applyOptions(o);
    return;
  }
  try {
    const stream = await ensureMic();
    if (seq !== captureSeq) {
      if (stream !== mediaStream) stream.getTracks().forEach((track) => track.stop());
      throw new DOMException("已取消", "AbortError");
    }
    mediaStream = stream;
    const ctx = await resumeAudioContext();
    if (seq !== captureSeq) throw new DOMException("已取消", "AbortError");
    sampleRate = ctx.sampleRate;
    applyOptions(o);
    sourceNode = ctx.createMediaStreamSource(stream);
    processor = ctx.createScriptProcessor(2048, 1, 1);
    silentGain = ctx.createGain();
    silentGain.gain.value = 0;
    processor.onaudioprocess = onAudio;
    sourceNode.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(getAudioContext().destination);
    running = true;
  } catch (e) {
    if (seq === captureSeq) releaseCapture(nextOwner);
    throw e;
  }
}

/** 停止采集并丢弃进行中的录音；麦克风流保留，下次启动更快。 */
export function stopCapture(by?: symbol): void {
  if (by !== owner) return;
  captureSeq++;
  opts = {};
  running = false;
  paused = false;
  resetAll();
  teardownGraph();
}

/** 停止采集并彻底关闭麦克风（系统的录音指示灯会熄灭）。 */
export function releaseCapture(by?: symbol): void {
  if (by !== owner) return;
  stopCapture(by);
  owner = undefined;
  mediaStream?.getTracks().forEach((t) => t.stop());
  mediaStream = null;
}

/** 暂停自动检测（宠物说话时调用，避免听见自己）；丢弃进行中的录音。 */
export function pause(by?: symbol): void {
  if (by !== owner || !running) return;
  paused = true;
  capturing = false;
  samples = [];
  preRoll = [];
  resetUtterStats();
  opts.onLevel?.(0);
}

/** 恢复自动检测；cooldownMs 内仍忽略声音，吃掉扬声器尾音。 */
export function resume(cooldownMs = COOLDOWN_MS, by?: symbol): void {
  if (by !== owner || !running) return;
  paused = false;
  cooldownUntil = performance.now() + Math.max(0, cooldownMs);
  if (!manual) {
    capturing = false;
    samples = [];
    preRoll = [];
    resetUtterStats();
  }
}

/** 按住说话开始：忽略 VAD 与暂停状态，直接整段录。需先 startCapture。 */
export function beginManual(): void {
  if (!running) throw new Error("麦克风还没打开");
  paused = false;
  capturing = false;
  resetUtterStats();
  samples = [];
  preRoll = [];
  manualMs = 0;
  manual = true;
}

/** 按住说话结束：返回录到的整段；没在录或几乎没有内容时返回 null。 */
export function endManual(): CapturedAudio | null {
  if (!manual) return null;
  manual = false;
  const raw = mergeChunks(samples);
  const capturedPeak = peak;
  samples = [];
  manualMs = 0;
  resetUtterStats();
  cooldownUntil = performance.now() + 120;
  if (raw.length < Math.floor(sampleRate * 0.1) || capturedPeak < 0.003) return null;
  return { samples: raw, sampleRate };
}

/** 自动模式下立刻结束当前这一段（相当于说完了）。 */
export function finishUtteranceNow(): void {
  finishUtterance();
}

export function isCaptureRunning(by?: symbol): boolean {
  return running && (by === undefined || by === owner);
}
export function isCapturePaused(): boolean {
  return paused;
}
export function isManualRecording(): boolean {
  return manual;
}
/** 自动模式下，是否正在录一段话 */
export function isUtteranceInProgress(): boolean {
  return capturing;
}
