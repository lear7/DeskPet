import type { Emotion } from "./emotion";
import { addMood, moodTick } from "./mood";

export type PetState =
  | "idle"
  | "happy"
  | "poked"
  | "dizzy"
  | "dragged"
  | "listen"
  | "talk"
  | "sleep"
  | "think"
  | "wait"
  | "love"
  | "surprised"
  | "sad"
  | "angry"
  | "proud"
  | "sleepy";

/** 一次性动作，由渲染器用弹簧 / 粒子演出。 */
export type PetAction =
  | "hop"
  | "bighop"
  | "jelly"
  | "giggle"
  | "sparkle"
  | "spin"
  | "flip"
  | "stretch"
  | "yawn"
  | "hum"
  | "shiver"
  | "peekL"
  | "peekR"
  | "lookAround"
  | "doze"
  | "notice"
  | "land"
  | "boing"
  | "hearts"
  | "bang"
  | "question"
  | "sweat"
  | "sigh"
  | "wake"
  | "celebrate"
  | "pop";

type Listener = (state: PetState, prev: PetState) => void;
type ActionListener = (action: PetAction, arg: number) => void;

/** 持久状态：必须由外部显式切换才会结束。 */
const PERSISTENT: ReadonlySet<PetState> = new Set([
  "listen",
  "think",
  "wait",
]);

export class PetFSM {
  state: PetState = "idle";
  /** 睡着前的无互动时长，毫秒；0 = 不睡 */
  sleepAfterMs = 180_000;

  private until = 0;
  private persist: PetState | null = null;
  private lastInteract = performance.now();
  private clicks: number[] = [];
  private listeners: Listener[] = [];
  private actionListeners: ActionListener[] = [];
  private lastPatAt = 0;

  private audio = 0;
  private audioAt = 0;
  private mic = 0;
  private micAt = 0;

  onChange(fn: Listener) {
    this.listeners.push(fn);
  }

  onAction(fn: ActionListener) {
    this.actionListeners.push(fn);
  }

  /** 触发一次性动作（行为调度器和交互层用）。 */
  act(action: PetAction, arg = 0) {
    for (const fn of this.actionListeners) fn(action, arg);
  }

  private set(next: PetState, durationMs = 0) {
    if (next === this.state && durationMs === 0) return;
    const prev = this.state;
    this.state = next;
    this.until = durationMs > 0 ? performance.now() + durationMs : 0;
    if (
      (next !== "sleep" && next !== "idle") ||
      (prev !== "sleep" && prev !== "idle")
    ) {
      this.lastInteract = performance.now();
    }
    for (const fn of this.listeners) fn(next, prev);
  }

  /** 定时状态结束 / 回落时去哪。 */
  private rest() {
    this.set(this.persist ?? "idle");
  }

  private enter(next: PetState, ms = 0) {
    if (PERSISTENT.has(next) && ms === 0) {
      this.persist = next;
      this.set(next);
    } else {
      this.set(next, ms);
    }
  }

  /** 距离触发睡觉的进度 0..1，行为和眼皮用。 */
  drowsiness(now = performance.now()): number {
    if (this.sleepAfterMs <= 0) return 0;
    if (this.state === "sleep") return 1;
    return Math.max(0, Math.min(1, (now - this.lastInteract) / this.sleepAfterMs));
  }

  idleForMs(now = performance.now()): number {
    return now - this.lastInteract;
  }

  /** 记一次互动，但不唤醒。 */
  touch() {
    this.lastInteract = performance.now();
  }

  // ── 交互事件 ─────────────────────────────────────

  /** 记一次点击；2 秒内累计 ≥5 次就晕，返回 true。 */
  private registerClick(now: number): boolean {
    this.clicks = this.clicks.filter((t) => now - t < 2000);
    this.clicks.push(now);
    if (this.clicks.length < 5) return false;
    this.clicks = [];
    addMood(-3);
    this.enter("dizzy", 2400);
    this.act("sweat");
    return true;
  }

  poke() {
    const now = performance.now();
    if (this.state === "sleep") {
      this.wake();
      return;
    }
    this.lastInteract = now;
    if (this.state === "dizzy") {
      this.act("jelly");
      return;
    }
    if (this.registerClick(now)) return;
    addMood(1);
    const r = Math.random();
    this.enter("happy", 1100);
    if (r < 0.55) {
      this.act("jelly");
      this.act("hop");
    } else if (r < 0.8) {
      this.act("jelly");
      this.act("sparkle");
    } else {
      this.act("giggle");
    }
  }

  doubleClick() {
    if (this.state === "sleep") {
      this.wake();
      return;
    }
    const now = performance.now();
    this.lastInteract = now;
    if (this.state === "dizzy") return;
    this.registerClick(now);
    if (this.clicks.length === 0) return;
    addMood(2);
    this.enter("happy", 1300);
    this.act("bighop");
    this.act(Math.random() < 0.7 ? "spin" : "flip");
    this.act("sparkle");
  }

  /** 来回摸头 */
  pat() {
    const now = performance.now();
    if (this.state === "sleep") {
      this.wake();
      return;
    }
    this.lastInteract = now;
    this.enter("love", 1900);
    if (now - this.lastPatAt > 800) {
      this.lastPatAt = now;
      addMood(2.5);
      this.act("hearts");
    }
  }

  startDrag() {
    this.lastInteract = performance.now();
    if (this.state === "sleep") this.act("wake");
    this.set("dragged");
  }

  endDrag() {
    if (this.state !== "dragged") return;
    this.enter("happy", 800);
    this.act("land");
  }

  /** 长按松手：power 0..1 */
  boing(power = 1) {
    this.lastInteract = performance.now();
    addMood(1);
    this.enter("happy", 1000);
    this.act("boing", power);
  }

  // ── 状态切换（对话 / 情绪） ──────────────────────

  listen() {
    this.enter("listen");
  }

  think() {
    this.enter("think");
  }

  waitState() {
    this.enter("wait");
  }

  /** ms ≤ 0 表示一直说到被切换；否则到期回到 listen/idle。 */
  talk(ms = 2000) {
    this.lastInteract = performance.now();
    this.set("talk", ms > 0 ? ms : 0);
    if (ms <= 0) this.persist = "talk";
  }

  idle() {
    this.persist = null;
    this.until = 0;
    this.set("idle");
  }

  setAudioLevel(v: number) {
    this.audio = Math.max(0, Math.min(1, v));
    this.audioAt = performance.now();
  }

  setMicLevel(v: number) {
    this.mic = Math.max(0, Math.min(1, v));
    this.micAt = performance.now();
  }

  /** 说话音量：外部超过 250ms 没给就用模拟包络。 */
  getAudioLevel(now = performance.now()): number {
    if (now - this.audioAt < 250) return this.audio;
    if (this.state !== "talk") return 0;
    const t = now / 1000;
    return Math.max(
      0,
      0.42 + 0.32 * Math.sin(t * 9.5) * Math.sin(t * 3.7 + 1) + 0.12 * Math.sin(t * 17),
    );
  }

  getMicLevel(now = performance.now()): number {
    if (now - this.micAt < 400) return this.mic;
    return 0;
  }

  express(emotion: Emotion, ms = 2500) {
    this.lastInteract = performance.now();
    switch (emotion) {
      case "neutral":
        this.idle();
        break;
      case "happy":
        this.enter("happy", ms);
        this.act("jelly");
        break;
      case "sad":
        this.enter("sad", ms);
        break;
      case "surprised":
        this.enter("surprised", ms);
        this.act("hop");
        this.act("bang");
        break;
      case "love":
        this.enter("love", ms);
        this.act("hearts");
        break;
      case "thinking":
        this.enter("think", ms);
        break;
      case "sleepy":
        this.enter("sleepy", ms);
        this.act("yawn");
        break;
      case "angry":
        this.enter("angry", ms);
        break;
      case "proud":
        this.celebrate(Math.max(ms, 2300));
        break;
    }
  }

  /** Grok「done」：彩色轨道环绕身体约 2 秒。 */
  celebrate(ms = 2300) {
    this.lastInteract = performance.now();
    addMood(2);
    this.enter("proud", ms);
    this.act("celebrate");
  }

  wake() {
    this.lastInteract = performance.now();
    if (this.state === "sleep") {
      this.enter("surprised", 900);
      this.act("wake");
    }
  }

  tick(now = performance.now()) {
    if (this.until && now >= this.until) {
      this.until = 0;
      this.rest();
    }
    // 深夜更容易睡着
    const h = new Date().getHours();
    const night = h >= 23 || h < 5 ? 0.6 : 1;
    if (
      this.state === "idle" &&
      this.sleepAfterMs > 0 &&
      now - this.lastInteract > this.sleepAfterMs * night
    ) {
      this.set("sleep");
    }
    moodTick(now, now - this.lastInteract);
  }
}
