/**
 * 语音/文字对话编排器：
 * 麦克风(VAD/按住说话) → WAV → 语音识别 → 大模型流式 → 情绪标签 → 分句 → 儿童安全过滤 → TTS 队列。
 * 只负责流水线，不碰 UI；上层通过回调把状态映射到宠物动画和气泡。
 */
import {
  beginManual,
  endManual,
  isCaptureRunning,
  isManualRecording,
  pause as vadPause,
  releaseCapture,
  resume as vadResume,
  startCapture,
  stopCapture,
  type CaptureOptions,
} from "../audio/vad";
import { samplesToWavBase64 } from "../audio/wav";
import type { Emotion } from "../pet/emotion";
import { TtsQueue } from "../pet/tts";
import { EmotionTagParser, SentenceChunker } from "./chunker";
import { listen } from "@tauri-apps/api/event";
import {
  clearHistory,
  isAbortError,
  loadHistory,
  saveHistory,
  streamChat,
  transcribeWav,
} from "./client";
import { inTauri } from "./bridge";
import { getLlmConfig, isLlmReady, loadLlmConfig, onLlmConfigChanged } from "./config";
import { buildSystemPrompt } from "./prompt";
import { checkKidSafe, safeFallbackLine, sanitizeForSpeech } from "./safety";
import type { ChatMessage, LlmConfig } from "./types";

export type VoiceChatState =
  | "idle"
  | "listening"
  | "hearing"
  | "transcribing"
  | "thinking"
  | "speaking"
  | "error";

export interface VoiceChatContext {
  childName: string;
  petName?: string;
}

export interface VoiceChatOptions {
  getContext: () => VoiceChatContext;
  onState?: (s: VoiceChatState) => void;
  onUserText?: (text: string) => void;
  /** visible：到目前为止可以展示的回复；done=true 表示文字已生成完（朗读可能还在继续） */
  onAssistantText?: (visible: string, done: boolean) => void;
  onEmotion?: (e: Emotion) => void;
  /** 宠物说话音量 0~1 */
  onSpeakLevel?: (v: number) => void;
  /** 麦克风音量 0~1 */
  onMicLevel?: (v: number) => void;
  onError?: (messageZh: string) => void;
}

interface Turn {
  cancelled: boolean;
  unsafe: boolean;
  committed: boolean;
  emotionSent: boolean;
  ac: AbortController;
  /** 已经展示给用户的文字 */
  visible: string;
  /** 已通过检查、送去朗读的句子 */
  spoken: string[];
}

const MIN_UTTERANCE_S = 0.35;
const HISTORY_STORE_MAX = 200;
const MIC_RELEASE_DELAY_MS = 20000;
const ERROR_STATE_MS = 1500;
const RESUME_COOLDOWN_MS = 450;

const MSG_NO_LLM = "还没配置大模型：右键 → 设置 → 大模型";
const MSG_STT_OFF = "语音识别没有打开，可以直接打字和我聊天哦（右键 → 设置 → 大模型）";

/** Whisper 对噪声常见的幻听 */
const STT_JUNK = [/^[嗯啊呃哦哈额唉]{1,3}[。.!！]?$/, /(amara\.org|字幕志愿者|字幕由|请不吝点赞|订阅.{0,6}频道)/i];

function isJunkTranscript(text: string): boolean {
  return STT_JUNK.some((re) => re.test(text));
}

function joinSentences(list: string[]): string {
  let out = "";
  for (const s of list) {
    if (out && /[A-Za-z0-9.,!?]$/.test(out) && /^[A-Za-z0-9]/.test(s)) out += " ";
    out += s;
  }
  return out;
}

/** 只留 user/assistant、合并相邻同角色、去掉开头的 assistant（部分供应商要求交替） */
function normalizeHistory(msgs: ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const m of msgs) {
    if (m.role !== "user" && m.role !== "assistant") continue;
    const content = (m.content ?? "").trim();
    if (!content) continue;
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content += " " + content;
    else out.push({ role: m.role, content });
  }
  while (out.length > 0 && out[0]!.role !== "user") out.shift();
  return out;
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function sttHint(error: unknown): string {
  const message = errText(error);
  if (message.startsWith("本机识别")) return message;
  if (message.includes("语音识别已关闭")) return MSG_STT_OFF;
  return "本机听写失败，请再说一次或使用键盘";
}

export class VoiceChat {
  private readonly opts: VoiceChatOptions;
  private readonly micOwner = Symbol("voiceChat");
  private readonly tts = new TtsQueue();
  private history: ChatMessage[] = [];
  private turn: Turn | null = null;
  private state: VoiceChatState = "idle";
  private stateBeforeError: VoiceChatState = "idle";
  private call: Promise<boolean> | null = null;
  private pttActive = false;
  private inputSeq = 0;
  private disposed = false;
  private errorTimer = 0;
  private releaseTimer = 0;
  private voiceVolume = 1;
  private readonly ready: Promise<void>;
  private readonly offs: Array<() => void> = [];

  constructor(options: VoiceChatOptions) {
    this.opts = options;
    this.offs.push(this.tts.onLevel((v) => this.cb(() => this.opts.onSpeakLevel?.(v))));
    this.offs.push(
      this.tts.onStart(() => {
        if (this.turn && !this.turn.cancelled) this.setState("speaking");
      }),
    );
    // 订阅一下，配置缓存才会随设置页的改动刷新
    this.offs.push(this.tts.onError((hint) => this.cb(() => this.opts.onError?.(hint))));
    this.offs.push(onLlmConfigChanged((cfg) => {
      if (cfg.stt.mode === "off") {
        if (this.isListening || this.pttActive || this.state === "transcribing") this.stopListening();
        this.tts.cancel();
      }
    }));
    if (inTauri()) {
      void listen("chat-history-cleared", () => {
        this.history = [];
      }).then((un) => this.disposed ? un() : this.offs.push(un)).catch(() => {});
    }
    this.ready = this.init();
  }

  get currentState(): VoiceChatState {
    return this.state;
  }
  get isListening(): boolean {
    return this.call !== null;
  }

  /** 对话朗读音量 0~1（设置页「语音音量」） */
  setVoiceVolume(v: number): void {
    this.voiceVolume = Math.min(1, Math.max(0, Number.isFinite(v) ? v : this.voiceVolume));
    this.tts.setOptions({ volume: this.voiceVolume });
  }
  /** 当前是否有一轮对话在进行（识别/思考/朗读） */
  get isBusy(): boolean {
    return this.turn !== null || this.state === "transcribing";
  }

  /* ---------- 对外接口 ---------- */

  /** 从调用起 isListening 即为 true，可在等待权限期间挂断。成功打开才 resolve true。 */
  async startListening(): Promise<boolean> {
    if (this.disposed) return false;
    if (this.call) return this.call;
    this.discardManual();
    this.clearReleaseTimer();
    const opening: Promise<boolean> = this.ready.then(async () => {
      if (this.call !== opening) return false;
      if (!this.checkReady(getLlmConfig(), true)) {
        this.call = null;
        return false;
      }
      try {
        await startCapture(this.captureOptions(true), this.micOwner);
      } catch (e) {
        if (this.call === opening) {
          this.call = null;
          this.reportError(`${errText(e)}。也可以直接打字和我聊天`);
        }
        return false;
      }
      if (this.call !== opening) return false;
      if (this.isBusy) this.pauseCapture();
      else this.setState("listening");
      return true;
    });
    this.call = opening;
    return opening;
  }

  /** 挂断：废弃迟到的输入，并停止本轮生成与朗读。 */
  stopListening(): void {
    this.call = null;
    this.pttActive = false;
    this.inputSeq++;
    this.abortCurrent();
    releaseCapture(this.micOwner);
    this.clearReleaseTimer();
    window.clearTimeout(this.errorTimer);
    this.setState("idle");
  }

  /** 按住说话：按下。会打断正在进行的回复。 */
  async pushToTalkStart(): Promise<boolean> {
    if (this.disposed || this.pttActive) return false;
    const seq = ++this.inputSeq;
    this.pttActive = true;
    await this.ready;
    const cfg = getLlmConfig();
    if (seq !== this.inputSeq || !this.pttActive) return false;
    if (this.call && !(await this.call)) {
      if (seq === this.inputSeq) this.pttActive = false;
      return false;
    }
    if (seq !== this.inputSeq || !this.pttActive) return false;
    if (!this.checkReady(cfg, true)) {
      this.pttActive = false;
      return false;
    }
    this.abortCurrent();
    this.clearReleaseTimer();
    try {
      if (!isCaptureRunning(this.micOwner)) await startCapture(this.captureOptions(false), this.micOwner);
    } catch (e) {
      if (seq !== this.inputSeq || !this.pttActive) return false;
      this.pttActive = false;
      this.reportError(`${errText(e)}。也可以直接打字和我聊天`);
      return false;
    }
    if (seq !== this.inputSeq || !this.pttActive || !isCaptureRunning(this.micOwner)) return false;
    beginManual();
    this.setState("hearing");
    return true;
  }

  /** 按住说话：松开，开始识别。 */
  pushToTalkEnd(): void {
    if (!this.pttActive) return;
    this.pttActive = false;
    if (!isCaptureRunning(this.micOwner) || !isManualRecording()) {
      if (!this.isListening) releaseCapture(this.micOwner);
      this.backToRest();
      return;
    }
    const rec = endManual();
    this.afterManual();
    if (!rec) {
      this.backToRest();
      return;
    }
    void this.handleUtterance(rec.samples, rec.sampleRate);
  }

  /** 发一条文字（会打断正在进行的回复），在这一轮结束时 resolve。 */
  async sendText(text: string): Promise<void> {
    const t = text.trim();
    if (!t || this.disposed) return;
    this.discardManual();
    await this.startTurn(t, ++this.inputSeq);
  }

  /** 打断：中止生成并停止朗读。 */
  interrupt(): void {
    this.discardManual();
    this.inputSeq++;
    this.abortCurrent();
    this.resumeCapture();
    this.backToRest();
  }

  async clearMemory(): Promise<void> {
    this.history = [];
    try {
      await clearHistory();
    } catch {
      /* 浏览器预览里没有后端 */
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopListening();
    this.state = "idle";
    for (const off of this.offs) off();
    this.offs.length = 0;
  }

  /* ---------- 内部：初始化 / 状态 ---------- */

  private async init(): Promise<void> {
    try {
      await loadLlmConfig();
    } catch {
      /* 浏览器预览：保持默认配置 */
    }
    try {
      const saved = await loadHistory();
      if (Array.isArray(saved)) {
        this.history = saved.filter(
          (m) =>
            m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string",
        );
      }
    } catch {
      /* ignore */
    }
  }

  private cb(fn: () => void): void {
    if (this.disposed) return;
    try {
      fn();
    } catch (e) {
      console.error("VoiceChat 回调出错", e);
    }
  }

  private restState(): VoiceChatState {
    return this.isListening ? "listening" : "idle";
  }

  private setState(s: VoiceChatState): void {
    if (this.disposed) return;
    if (s === this.state && s !== "error") return;
    this.state = s;
    this.cb(() => this.opts.onState?.(s));
  }

  /** 没有对话在进行时回到 listening/idle */
  private backToRest(): void {
    if (this.turn) return;
    this.setState(this.restState());
  }

  private reportError(message: string): void {
    this.cb(() => this.opts.onError?.(message));
    if (this.state !== "error") this.stateBeforeError = this.state;
    this.setState("error");
    window.clearTimeout(this.errorTimer);
    this.errorTimer = window.setTimeout(() => {
      if (this.state === "error") {
        const back = this.turn ? this.stateBeforeError : this.restState();
        this.state = back === "error" ? this.restState() : back;
        const s = this.state;
        this.cb(() => this.opts.onState?.(s));
      }
    }, ERROR_STATE_MS);
  }

  private checkReady(cfg: LlmConfig, needStt: boolean): boolean {
    if (!isLlmReady(cfg)) {
      this.reportError(MSG_NO_LLM);
      return false;
    }
    if (needStt && cfg.stt.mode === "off") {
      this.reportError(MSG_STT_OFF);
      return false;
    }
    return true;
  }

  /* ---------- 内部：采集 ---------- */

  private captureOptions(auto: boolean): CaptureOptions {
    return {
      auto,
      endSilenceMs: 800,
      maxUtteranceMs: 15000,
      preRollMs: 200,
      onSpeechStart: () => {
        if (!this.turn) this.setState("hearing");
      },
      onRejected: () => this.backToRest(),
      onLevel: (v) => this.cb(() => this.opts.onMicLevel?.(v)),
      onUtterance: (samples, rate) => void this.handleUtterance(samples, rate),
    };
  }

  private pauseCapture(): void {
    if (!isManualRecording()) vadPause(this.micOwner);
  }

  private resumeCapture(): void {
    if (this.isListening && !isManualRecording()) {
      vadResume(RESUME_COOLDOWN_MS, this.micOwner);
    }
  }

  private discardManual(): void {
    if (!this.pttActive) return;
    this.pttActive = false;
    if (this.isListening) {
      if (isCaptureRunning(this.micOwner)) endManual();
    } else {
      releaseCapture(this.micOwner);
    }
  }

  /** 按住说话结束后：监听中恢复自动检测，否则关掉采集图，稍后释放麦克风 */
  private afterManual(): void {
    if (this.isListening) {
      vadResume(300, this.micOwner);
      return;
    }
    stopCapture(this.micOwner);
    this.clearReleaseTimer();
    this.releaseTimer = window.setTimeout(() => {
      if (!this.isListening && !this.pttActive) releaseCapture(this.micOwner);
    }, MIC_RELEASE_DELAY_MS);
  }

  private clearReleaseTimer(): void {
    window.clearTimeout(this.releaseTimer);
    this.releaseTimer = 0;
  }

  /* ---------- 内部：一轮对话 ---------- */

  private async handleUtterance(samples: Float32Array, rate: number): Promise<void> {
    if (this.disposed) return;
    if (samples.length / rate < MIN_UTTERANCE_S) {
      this.backToRest();
      return;
    }
    const seq = ++this.inputSeq;
    this.pauseCapture();
    this.setState("transcribing");
    await this.ready;
    if (seq !== this.inputSeq) return;
    const cfg = getLlmConfig();
    if (!this.checkReady(cfg, true)) {
      this.resumeCapture();
      return;
    }

    let text = "";
    try {
      text = (await transcribeWav(samplesToWavBase64(samples, rate))).trim();
    } catch (e) {
      if (seq !== this.inputSeq) return;
      this.reportError(sttHint(e));
      this.resumeCapture();
      return;
    }
    if (seq !== this.inputSeq || this.disposed) return;
    if (!text || isJunkTranscript(text)) {
      this.resumeCapture();
      this.backToRest();
      return;
    }
    await this.startTurn(text, seq);
  }

  private async startTurn(text: string, seq: number): Promise<void> {
    this.pauseCapture();
    await this.ready;
    if (seq !== this.inputSeq || this.disposed) return;
    const cfg = getLlmConfig();
    if (!this.checkReady(cfg, false)) {
      this.resumeCapture();
      return;
    }

    this.abortCurrent();
    const turn: Turn = {
      cancelled: false,
      unsafe: false,
      committed: false,
      emotionSent: false,
      ac: new AbortController(),
      visible: "",
      spoken: [],
    };
    this.turn = turn;
    this.history.push({ role: "user", content: text });
    this.cb(() => this.opts.onUserText?.(text));
    this.setState("thinking");
    await this.runTurn(turn, cfg);
  }

  private async runTurn(turn: Turn, cfg: LlmConfig): Promise<void> {
    const ctx = this.opts.getContext();
    const kid = cfg.kidSafe;
    const system = buildSystemPrompt({
      petName: ctx.petName?.trim() || cfg.petName,
      childName: ctx.childName,
      kidSafe: kid,
      extra: cfg.systemPrompt,
      now: new Date(),
    });
    const recent = this.history.slice(-Math.max(2, cfg.maxHistory));
    const messages: ChatMessage[] = [
      { role: "system", content: system },
      ...normalizeHistory(recent),
    ];
    this.tts.setOptions({

      rate: kid ? 0.95 : 1.05,
      pitch: kid ? 1.2 : 1.0,
      volume: this.voiceVolume,
    });

    const parser = new EmotionTagParser();
    const chunker = new SentenceChunker();
    let rawVisible = "";

    const ingest = (text: string) => {
      if (!text || turn.cancelled || turn.unsafe) return;
      rawVisible += text;
      for (const s of chunker.push(text)) {
        this.speakSentence(turn, s, cfg);
        if (turn.unsafe) return;
      }
      // 成人模式实时展示；儿童模式只展示通过检查的句子（见 speakSentence）
      if (!kid) this.showVisible(turn, sanitizeForSpeech(rawVisible), false);
    };

    let failure: unknown = null;
    try {
      await streamChat(messages, {
        signal: turn.ac.signal,
        onDelta: (delta) => {
          if (turn.cancelled || turn.unsafe) return;
          const r = parser.push(delta);
          if (parser.done && !turn.emotionSent) this.sendEmotion(turn, r.emotion ?? "neutral");
          ingest(r.text);
        },
      });
    } catch (e) {
      failure = e;
    }

    if (turn.cancelled || this.turn !== turn) return;

    if (!failure && !turn.unsafe) {
      ingest(parser.flush());
      if (!turn.emotionSent) this.sendEmotion(turn, "neutral");
      if (!turn.unsafe) {
        for (const s of chunker.flush()) {
          this.speakSentence(turn, s, cfg);
          if (turn.unsafe) break;
        }
      }
    }

    if (turn.unsafe) {
      await this.speakFallback(turn, ctx.childName);
      return;
    }

    if (failure && !isAbortError(failure)) {
      this.reportError(`大模型没有回应：${errText(failure)}`);
    }

    const finalText = kid ? joinSentences(turn.spoken) : sanitizeForSpeech(rawVisible);
    if (!finalText) {
      if (!failure) this.reportError("大模型没有返回内容，再试一次吧");
      this.dropUserMessage();
      this.endTurn(turn);
      return;
    }

    this.showVisible(turn, finalText, true);
    this.commitAssistant(turn, finalText);
    await this.tts.whenIdle();
    this.endTurn(turn);
  }

  /** 一句话：清理 → 儿童安全检查 → 展示 → 送去朗读 */
  private speakSentence(turn: Turn, raw: string, cfg: LlmConfig): void {
    if (turn.cancelled || turn.unsafe) return;
    const clean = sanitizeForSpeech(raw);
    if (!clean) return;
    if (cfg.kidSafe && !checkKidSafe(clean)) {
      turn.unsafe = true;
      turn.ac.abort();
      this.tts.cancel();
      return;
    }
    turn.spoken.push(clean);
    if (cfg.kidSafe) this.showVisible(turn, joinSentences(turn.spoken), false);
    if (!turn.cancelled && getLlmConfig().stt.mode !== "off") this.tts.enqueue(clean);
  }

  private async speakFallback(turn: Turn, childName: string): Promise<void> {
    const line = safeFallbackLine(childName);
    turn.spoken = [line];
    turn.emotionSent = false;
    this.sendEmotion(turn, "neutral");
    this.showVisible(turn, line, true);
    this.commitAssistant(turn, line);
    if (!turn.cancelled && getLlmConfig().stt.mode !== "off") this.tts.enqueue(line);
    await this.tts.whenIdle();
    this.endTurn(turn);
  }

  private sendEmotion(turn: Turn, e: Emotion): void {
    if (turn.cancelled || turn.emotionSent) return;
    turn.emotionSent = true;
    this.cb(() => this.opts.onEmotion?.(e));
  }

  private showVisible(turn: Turn, text: string, done: boolean): void {
    if (turn.cancelled || this.turn !== turn) return;
    if (!done && text === turn.visible) return;
    turn.visible = text;
    this.cb(() => this.opts.onAssistantText?.(text, done));
  }

  private commitAssistant(turn: Turn, text: string): void {
    if (turn.committed) return;
    turn.committed = true;
    this.history.push({ role: "assistant", content: text });
    this.persist();
  }

  private dropUserMessage(): void {
    const last = this.history[this.history.length - 1];
    if (last && last.role === "user") this.history.pop();
  }

  private persist(): void {
    if (this.history.length > HISTORY_STORE_MAX) {
      this.history.splice(0, this.history.length - HISTORY_STORE_MAX);
    }
    saveHistory(this.history).catch(() => {});
  }

  private endTurn(turn: Turn): void {
    if (this.turn !== turn) return;
    this.turn = null;
    this.resumeCapture();
    this.setState(this.restState());
  }

  /** 中止当前一轮：停止生成与朗读，用户已经听到的部分记入历史 */
  private abortCurrent(): void {
    const turn = this.turn;
    if (!turn) return;
    turn.cancelled = true;
    this.turn = null;
    turn.ac.abort();
    this.tts.cancel();
    if (!turn.committed && turn.visible) {
      turn.committed = true;
      this.history.push({ role: "assistant", content: turn.visible });
      this.persist();
    }
  }
}
