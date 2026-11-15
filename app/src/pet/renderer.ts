import type { PetConfig, PetShape } from "./config";
import {
  drawEyes,
  E_GY,
  E_H,
  E_OY,
  E_SLANT,
  E_W,
  EyeRig,
  makeEyeDrawCtx,
  type EyeDrawCtx,
  type EyeMode,
} from "./eyes";
import type { PetAction, PetState } from "./fsm";
import { getMood } from "./mood";
import { ParticleSystem } from "./particles";
import { bodyPath, SHAPE_META } from "./shapes";
import {
  clamp,
  easeInOutCubic,
  envelope,
  rand,
  Spring,
} from "./spring";

export interface RenderInput {
  cfg: PetConfig;
  state: PetState;
  /** 保留字段；渲染器内部统一使用 performance.now() */
  time: number;
  playMode: boolean;
  /** 光标在窗口内的逻辑坐标（可在窗口外 / 负数），cursorAt = 最近一次移动的时间戳，0 = 未知 */
  cursorX: number;
  cursorY: number;
  cursorAt: number;
  audioLevel: number;
  micLevel: number;
  dragging: boolean;
  /** 窗口拖动速度，逻辑 px/s */
  dragVx: number;
  dragVy: number;
  /** 长按挤压进度 0..1 */
  press: number;
  /** 困倦程度 0..1 */
  drowsy: number;
}

export interface PetLayout {
  w: number;
  h: number;
  /** 身体中心 x、静止时身体中心 y、地面线 y */
  cx: number;
  cy: number;
  groundY: number;
  /** 身体像素尺寸 */
  size: number;
  /** 命中区域（含少量余量） */
  x: number;
  y: number;
  bw: number;
  bh: number;
}

/**
 * 陪玩模式底部预留：菜单高度 + 与阴影的空隙。
 * 窗口本身也收成紧凑尺寸，避免上半截大片空白像「空边框」。
 */
export const HUD_MENU = 46;
export const HUD_GAP = 18;
export const HUD_RESERVE = HUD_MENU + HUD_GAP;
/** 顶部留给气泡的薄边，气泡叠在身体上方，不再空出一大截。 */
export const BUBBLE_PAD = 22;

export function makeLayout(): PetLayout {
  return { w: 0, h: 0, cx: 0, cy: 0, groundY: 0, size: 0, x: 0, y: 0, bw: 0, bh: 0 };
}

/** 窗口内宠物布局：身体尽量撑满可用区，脚底阴影与菜单之间留出 HUD_GAP。 */
export function petLayout(
  w: number,
  h: number,
  cfg: PetConfig,
  playMode: boolean,
  out: PetLayout = makeLayout(),
): PetLayout {
  const meta = SHAPE_META[cfg.shape] ?? SHAPE_META.circle;
  const topPad = playMode ? BUBBLE_PAD : 4;
  const reserve = playMode ? HUD_RESERVE : 4;
  const usableH = Math.max(48, h - reserve - topPad);
  const S =
    Math.min(w * 0.78, usableH * 0.94) * cfg.scale * meta.mul;
  out.w = w;
  out.h = h;
  out.size = S;
  out.cx = w / 2;
  // 脚底落在「菜单上方空隙」的顶边，阴影不会压到按钮
  out.groundY = h - reserve;
  out.cy = out.groundY - meta.bottom * S;
  const bodyH = (meta.top + meta.bottom) * S;
  out.x = out.cx - S * 0.55;
  out.bw = S * 1.1;
  out.y = Math.max(2, out.groundY - bodyH - S * 0.04);
  out.bh = bodyH + S * 0.1;
  return out;
}

// ── 特效槽 ─────────────────────────────────────────
const FX_SPIN = 1;
const FX_FLIP = 2;
const FX_STRETCH = 3;
const FX_YAWN = 4;
const FX_HUM = 5;
const FX_SHIVER = 6;
const FX_PEEK = 7;
const FX_LOOK = 8;
const FX_DOZE = 9;
const FX_GIGGLE = 10;
const FX_SIGH = 11;
const FX_WIDEN = 12;
const FX_ORBIT = 13;
const FX_SLOTS = 8;

const LOOK_X = [-0.85, 0.85, -0.3, 0.55];
const LOOK_Y = [-0.15, -0.2, -0.7, 0.15];

const ORBIT_COLORS = ["#8BE04E", "#FF5A5F", "#38D0C0", "#A78BFA"];
const ORBIT_ANG = [-0.4, 0.5, 1.35, -1.1];
const ORBIT_RX = [0.74, 0.7, 0.62, 0.66];
const ORBIT_RY = [0.22, 0.2, 0.2, 0.18];
const ORBIT_SPEED = [3.4, -2.8, 3.9, -3.1];
const ORBIT_N = 3;

const SHADOW_W: Record<PetShape, number> = {
  circle: 0.3,
  oval: 0.4,
  squircle: 0.4,
  pill: 0.42,
  triangle: 0.4,
  hexagon: 0.3,
  cloud: 0.4,
  teardrop: 0.28,
  blob: 0.34,
};

const GRAVITY = 13;
const REST_GAZE_X = 0.6;
const REST_GAZE_Y = -0.45;

type InternalAction = PetAction | "_launch";

export class PetRenderer {
  readonly layout: PetLayout = makeLayout();
  /** 0 平静(15fps) 1 一般(30fps) 2 活跃(60fps) */
  level = 1;

  private sx = new Spring(1, 230, 10);
  private sy = new Spring(1, 230, 10);
  private rot = new Spring(0, 150, 9.5);
  private px = new Spring(0, 120, 14);
  private yo = new Spring(0, 160, 16);
  private dots = new Spring(0, 200, 20);
  private gx = new Spring(REST_GAZE_X, 320, 26);
  private gy = new Spring(REST_GAZE_Y, 320, 26);

  /** 弹道式 y（相对 size，向上为负） */
  private by = 0;
  private bvy = 0;

  private eyes = new EyeRig();
  private eo: EyeDrawCtx = makeEyeDrawCtx();
  private particles = new ParticleSystem();

  private lastT = 0;
  private lvl = 0;
  private mic = 0;
  private introAlpha = 1;
  private introAt = 0;
  private introPending = false;

  private nextBlink = 0;
  private blinkAt = -1000;
  private nextSac = 0;
  private sacX = 0;
  private sacY = 0;

  private nextZ = 0;
  private nextPuff = 0;
  private nextTear = 0;
  private nextHeart = 0;
  private nextNote = 0;

  private fxK = new Int8Array(FX_SLOTS);
  private fxT0 = new Float64Array(FX_SLOTS);
  private fxDur = new Float64Array(FX_SLOTS);
  private fxA = new Float32Array(FX_SLOTS);
  private fxFlag = new Uint8Array(FX_SLOTS);

  // 每帧累计的特效贡献
  private fRot = 0;
  private fX = 0;
  private fY = 0;
  private fSx = 0;
  private fSy = 0;
  private fSpin = 0;
  private fFlip = 1;
  private fEye: EyeMode | "" = "";
  private fGaze = false;
  private fGX = 0;
  private fGY = 0;
  private fFast = false;
  private orbitP = -1;

  private pendAt = new Float64Array(6);
  private pendAct: InternalAction[] = ["hop", "hop", "hop", "hop", "hop", "hop"];
  private pendArg = new Float32Array(6);
  private pendOn = new Uint8Array(6);

  private accent = "#1D8CFF";
  private accentFor = "";

  private headX = 0;
  private headY = 0;
  private eyeX = 0;
  private eyeY = 0;

  constructor(private canvas: HTMLCanvasElement) {}

  // ── 对外 ────────────────────────────────────────

  /** 动作入口：FSM 的 onAction 直接接这里。 */
  perform(a: PetAction, arg = 0) {
    this.run(a, arg);
  }

  /** 入场：从上方掉落弹跳，随后"发现"用户。 */
  playIntro() {
    this.introPending = true;
  }

  frameIntervalMs(): number {
    return this.level >= 2 ? 1000 / 62 : this.level === 1 ? 1000 / 30 : 1000 / 15;
  }

  /** 眼睛当前位置（窗口逻辑 px），气泡等可以参考。 */
  getHead(): { x: number; y: number } {
    return { x: this.headX, y: this.headY };
  }

  // ── 动作演出 ────────────────────────────────────

  private later(ms: number, a: InternalAction, arg = 0) {
    for (let i = 0; i < 6; i++) {
      if (!this.pendOn[i]) {
        this.pendOn[i] = 1;
        this.pendAt[i] = performance.now() + ms;
        this.pendAct[i] = a;
        this.pendArg[i] = arg;
        return;
      }
    }
  }

  private startFx(kind: number, dur: number, a = 0) {
    const now = performance.now();
    let slot = -1;
    for (let i = 0; i < FX_SLOTS; i++) {
      if (this.fxK[i] === kind) {
        slot = i;
        break;
      }
      if (slot < 0 && this.fxK[i] === 0) slot = i;
    }
    if (slot < 0) slot = 0;
    this.fxK[slot] = kind;
    this.fxT0[slot] = now;
    this.fxDur[slot] = dur;
    this.fxA[slot] = a;
    this.fxFlag[slot] = 0;
  }

  private launch(v: number) {
    if (this.by < -0.03) return;
    this.bvy = -v;
    this.sy.kick(v * 0.7);
    this.sx.kick(-v * 0.45);
  }

  private crouch(v: number) {
    this.sy.kick(-v);
    this.sx.kick(v * 0.7);
  }

  private run(a: InternalAction, arg: number) {
    const S = this.layout.size;
    switch (a) {
      case "hop":
        this.crouch(3);
        this.later(100, "_launch", 2.3);
        break;
      case "bighop":
        this.crouch(3.8);
        this.later(120, "_launch", 3.5);
        break;
      case "_launch":
        this.launch(arg);
        break;
      case "jelly": {
        const k = 5.5;
        this.sx.kick(k);
        this.sy.kick(-k);
        this.rot.kick((Math.random() - 0.5) * 3);
        break;
      }
      case "giggle":
        this.startFx(FX_GIGGLE, 1000);
        this.sx.kick(3);
        this.sy.kick(-3);
        break;
      case "sparkle":
        this.particles.sparkles(
          this.layout.cx,
          this.layout.cy - S * 0.1,
          S * 0.62,
          S * 0.07,
          6,
        );
        break;
      case "spin":
        this.startFx(FX_SPIN, 900, Math.random() < 0.5 ? 1 : -1);
        this.launch(1.9);
        break;
      case "flip":
        this.startFx(FX_FLIP, 800);
        this.launch(2.4);
        break;
      case "stretch":
        this.startFx(FX_STRETCH, 1600);
        break;
      case "yawn":
        this.startFx(FX_YAWN, 2000);
        break;
      case "hum":
        this.startFx(FX_HUM, 3200);
        this.nextNote = 0;
        break;
      case "shiver":
        this.startFx(FX_SHIVER, 1400);
        break;
      case "peekL":
        this.startFx(FX_PEEK, 2000, -1);
        break;
      case "peekR":
        this.startFx(FX_PEEK, 2000, 1);
        break;
      case "lookAround":
        this.startFx(FX_LOOK, 2600);
        break;
      case "doze":
        this.startFx(FX_DOZE, 2800);
        this.later(2800, "notice");
        break;
      case "notice":
        this.crouch(1.6);
        this.later(80, "_launch", 1.7);
        this.startFx(FX_WIDEN, 900);
        break;
      case "land":
        this.sy.kick(-3);
        this.sx.kick(2.2);
        this.bvy = -0.9;
        this.by = -0.001;
        break;
      case "boing":
        this.startFx(FX_WIDEN, 500);
        this.sy.kick(3 + arg * 3);
        this.bvy = -(2.9 + arg * 1.6);
        this.by = -0.001;
        this.sx.kick(-2 - arg * 2);
        this.particles.sparkles(
          this.layout.cx,
          this.layout.cy,
          S * 0.6,
          S * 0.06,
          4,
        );
        break;
      case "hearts":
        this.particles.hearts(this.headX, this.headY + S * 0.1, S * 0.09, 4);
        break;
      case "bang":
        this.particles.emit(
          "bang",
          this.headX + S * 0.3,
          this.headY + S * 0.05,
          S * 0.13,
          0,
          -4,
          1.0,
        );
        break;
      case "question":
        this.particles.emit(
          "question",
          this.headX + S * 0.3,
          this.headY + S * 0.05,
          S * 0.13,
          0,
          -4,
          1.2,
        );
        break;
      case "sweat":
        this.particles.emit(
          "sweat",
          this.headX + S * 0.3,
          this.headY + S * 0.2,
          S * 0.045,
          6,
          -8,
          1.1,
        );
        break;
      case "sigh":
        this.startFx(FX_SIGH, 2000);
        break;
      case "wake":
        this.startFx(FX_STRETCH, 1500);
        this.startFx(FX_WIDEN, 700);
        this.run("bang", 0);
        this.crouch(1.2);
        this.later(90, "_launch", 1.5);
        break;
      case "celebrate":
        this.startFx(FX_ORBIT, 2300);
        this.crouch(2);
        this.later(100, "_launch", 2.2);
        this.particles.sparkles(
          this.layout.cx,
          this.layout.cy,
          S * 0.7,
          S * 0.06,
          5,
        );
        break;
      case "pop":
        this.sx.x = 0.55;
        this.sy.x = 0.55;
        this.sx.v = 0;
        this.sy.v = 0;
        this.startFx(FX_WIDEN, 700);
        break;
    }
  }

  private runIntro(now: number) {
    this.introPending = false;
    this.by = -1.25;
    this.bvy = 0;
    this.introAlpha = 0;
    this.introAt = now;
    this.sx.snap(1);
    this.sy.snap(1);
    this.later(900, "notice");
    this.later(2200, "lookAround");
  }

  // ── 每帧更新 ────────────────────────────────────

  private stepFx(now: number) {
    this.fRot = this.fX = this.fY = this.fSx = this.fSy = 0;
    this.fSpin = 0;
    this.fFlip = 1;
    this.fEye = "";
    this.fGaze = false;
    this.fFast = false;
    this.orbitP = -1;

    for (let i = 0; i < FX_SLOTS; i++) {
      const k = this.fxK[i]!;
      if (k === 0) continue;
      const dur = this.fxDur[i]!;
      const p = (now - this.fxT0[i]!) / dur;
      if (p >= 1) {
        this.fxK[i] = 0;
        continue;
      }
      const q = p < 0 ? 0 : p;
      const a = this.fxA[i]!;
      switch (k) {
        case FX_SPIN:
          this.fSpin += a * Math.PI * 2 * easeInOutCubic(q);
          this.fFast = true;
          break;
        case FX_FLIP:
          this.fFlip = Math.cos(Math.PI * 2 * easeInOutCubic(q));
          this.fFast = true;
          break;
        case FX_STRETCH: {
          const e = envelope(q, 0.3, 0.35);
          this.fSy += 0.22 * e;
          this.fSx -= 0.1 * e;
          if (e > 0.6) this.fEye = this.fEye || "closed";
          break;
        }
        case FX_YAWN: {
          const e = envelope(q, 0.3, 0.3);
          this.fSy += 0.08 * e;
          this.fSx += 0.07 * e;
          if (e > 0.4) this.fEye = this.fEye || "closed";
          break;
        }
        case FX_HUM: {
          const e = envelope(q, 0.15, 0.15);
          this.fRot += Math.sin(now * 0.0055) * 0.07 * e;
          this.fY -= Math.abs(Math.sin(now * 0.0055)) * 0.014 * e;
          this.fEye = this.fEye || "happy";
          this.fFast = true;
          if (now > this.nextNote && e > 0.3) {
            this.nextNote = now + 430;
            const S = this.layout.size;
            this.particles.emit(
              "note",
              this.headX + (Math.random() < 0.5 ? -1 : 1) * S * 0.3,
              this.headY + S * 0.2,
              S * 0.1,
              (Math.random() - 0.5) * 12,
              -26,
              1.5,
            );
          }
          break;
        }
        case FX_SHIVER: {
          const e = envelope(q, 0.1, 0.2);
          this.fX += Math.sin(now * 0.08) * 0.007 * e;
          this.fRot += Math.sin(now * 0.07) * 0.02 * e;
          this.fEye = this.fEye || "worry";
          this.fFast = true;
          break;
        }
        case FX_PEEK: {
          const e = envelope(q, 0.25, 0.3);
          this.fX += a * 0.14 * e;
          this.fRot += a * 0.15 * e;
          if (e > 0.3) {
            this.fGaze = true;
            this.fGX = a * 0.9;
            this.fGY = 0.05;
          }
          break;
        }
        case FX_LOOK: {
          const idx = Math.min(LOOK_X.length - 1, Math.floor(q * LOOK_X.length));
          this.fGaze = true;
          this.fGX = LOOK_X[idx]!;
          this.fGY = LOOK_Y[idx]!;
          break;
        }
        case FX_DOZE: {
          const e = envelope(q, 0.25, 0.1);
          this.fRot += e * (0.05 + 0.045 * Math.sin(now * 0.006));
          this.fSy -= 0.03 * e;
          if (e > 0.2) this.fEye = this.fEye || "sleepy";
          break;
        }
        case FX_GIGGLE: {
          const e = envelope(q, 0.08, 0.4);
          this.fRot += Math.sin(now * 0.045) * 0.13 * e;
          this.fSx += Math.sin(now * 0.045 + 1) * 0.04 * e;
          this.fEye = this.fEye || "happy";
          this.fFast = true;
          break;
        }
        case FX_SIGH: {
          const e = envelope(q, 0.3, 0.4);
          this.fSy -= 0.06 * e;
          this.fSx += 0.03 * e;
          this.fEye = this.fEye || "sad";
          if (q > 0.4 && !this.fxFlag[i]) {
            this.fxFlag[i] = 1;
            const S = this.layout.size;
            this.particles.emit(
              "puff",
              this.headX + S * 0.28,
              this.headY + S * 0.5,
              S * 0.05,
              16,
              -10,
              0.9,
            );
          }
          break;
        }
        case FX_WIDEN:
          this.fEye = this.fEye || "surprised";
          break;
        case FX_ORBIT:
          this.orbitP = q;
          this.fEye = this.fEye || "proud";
          this.fFast = true;
          break;
      }
    }
  }

  private stepPending(now: number) {
    for (let i = 0; i < 6; i++) {
      if (this.pendOn[i] && now >= this.pendAt[i]!) {
        this.pendOn[i] = 0;
        this.run(this.pendAct[i]!, this.pendArg[i]!);
      }
    }
  }

  private updateAccent(color: string) {
    if (color === this.accentFor) return;
    this.accentFor = color;
    const n = parseInt(color.replace("#", "").slice(0, 6), 16);
    const lum =
      (((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114);
    this.accent = lum < 50 ? "#8E8E93" : color;
  }

  private update(dt: number, now: number, input: RenderInput) {
    const { cfg, state } = input;
    const L = this.layout;
    const S = L.size;
    const meta = SHAPE_META[cfg.shape] ?? SHAPE_META.circle;
    const t = now / 1000;
    const dragging = input.dragging || state === "dragged";

    this.stepPending(now);
    this.stepFx(now);

    // ── 入场淡入
    if (this.introAlpha < 1) {
      this.introAlpha = clamp((now - this.introAt) / 140, 0, 1);
    }

    // ── 眨眼 / 扫视
    if (now > this.nextBlink) {
      this.blinkAt = now;
      this.nextBlink = now + (Math.random() < 0.18 ? 280 : rand(2200, 5400));
    }
    if (now > this.nextSac) {
      this.nextSac = now + rand(700, 2600);
      if (Math.random() < 0.3) {
        this.sacX = 0;
        this.sacY = 0;
      } else {
        this.sacX = rand(-0.28, 0.28);
        this.sacY = rand(-0.2, 0.2);
      }
    }

    // ── 视线目标
    let tgx: number;
    let tgy: number;
    if (this.fGaze) {
      tgx = this.fGX;
      tgy = this.fGY;
    } else if (
      cfg.followCursor &&
      input.cursorAt > 0 &&
      now - input.cursorAt < 12000
    ) {
      const dx = input.cursorX - L.cx;
      const dy = input.cursorY - L.cy;
      const d = Math.hypot(dx, dy) || 1;
      const m = Math.min(1, d / 140);
      tgx = (dx / d) * m;
      tgy = (dy / d) * m;
    } else {
      tgx = REST_GAZE_X + this.sacX;
      tgy = REST_GAZE_Y + this.sacY;
    }
    this.gx.t = tgx;
    this.gy.t = tgy;

    // ── 音量
    const audio = input.audioLevel;
    this.lvl += (audio - this.lvl) * (1 - Math.exp(-dt * (audio > this.lvl ? 30 : 10)));
    let micIn = input.micLevel;
    if (state === "listen") micIn = Math.max(micIn, 0.12 + 0.08 * Math.sin(t * 3.2));
    this.mic += (micIn - this.mic) * (1 - Math.exp(-dt * (micIn > this.mic ? 25 : 8)));

    // ── 眼睛目标
    let mode: EyeMode = state;
    if (this.fEye) mode = this.fEye;
    else if (input.press > 0.12 && state === "idle") mode = "worry";
    this.eyes.setMode(mode);
    const tg = this.eyes.tgt;
    const calmMode = mode === "idle";
    const mood = getMood();
    const moodSad = clamp((35 - mood) / 35, 0, 1);
    if (calmMode) {
      const dd = clamp((input.drowsy - 0.55) / 0.45, 0, 1);
      tg[E_H] = tg[E_H]! * (1 - 0.5 * dd) * (1 - 0.1 * moodSad);
      tg[E_OY] = tg[E_OY]! + 0.02 * dd + 0.02 * moodSad;
      tg[E_SLANT] = tg[E_SLANT]! - 0.3 * moodSad;
      tg[E_GY] = tg[E_GY]! + 0.15 * moodSad;
    }
    if (state === "listen") {
      tg[E_H] = tg[E_H]! * (1 + 0.35 * this.mic);
      tg[E_W] = tg[E_W]! * (1 + 0.14 * this.mic);
    }
    if (state === "talk") {
      tg[E_H] = tg[E_H]! * (1 + 0.2 * this.lvl);
      tg[E_OY] = tg[E_OY]! - 0.014 * this.lvl;
    }
    if (input.press > 0.12) {
      tg[E_H] = tg[E_H]! * (1 - 0.35 * input.press);
    }
    if (state === "sleep") {
      tg[E_H] = tg[E_H]! * (1 + Math.sin(t * 1.25) * 0.18);
    }

    // ── 身体目标
    let tsx = 1;
    let tsy = 1;
    let trot = 0;
    let tx = 0;
    let ty = 0;
    const breath = Math.sin(t * 2.1) * 0.014;
    tsy = 1 + breath;
    tsx = 1 - breath * 0.6;
    trot = Math.sin(t * 0.9) * 0.012;

    switch (state) {
      case "sleep": {
        const b = Math.sin(t * 1.25) * 0.022;
        tsy = 0.955 + b;
        tsx = 1.035 - b * 0.7;
        trot = 0.05;
        break;
      }
      case "sleepy":
        tsy = 0.975 + breath;
        trot = 0.03 + Math.sin(t * 0.7) * 0.03;
        break;
      case "listen":
        tsy = 1.04 + this.mic * 0.05;
        tsx = 0.98 - this.mic * 0.02;
        ty = -0.01 - this.mic * 0.012;
        break;
      case "talk":
        tsy = 1 + this.lvl * 0.075;
        tsx = 1 - this.lvl * 0.05;
        ty = -this.lvl * 0.032;
        trot = Math.sin(t * 5) * 0.03 * this.lvl;
        break;
      case "think":
        trot = -0.045;
        tx = -0.012;
        break;
      case "love":
        trot = Math.sin(t * 4.2) * 0.05;
        tsy = 1 + Math.sin(t * 8) * 0.03;
        tsx = 1 - Math.sin(t * 8) * 0.02;
        break;
      case "dizzy":
        trot = Math.sin(t * 5.5) * 0.16;
        tx = Math.sin(t * 2.7) * 0.03;
        tsx = 1.03;
        tsy = 0.97;
        break;
      case "sad":
        tsy = 0.95;
        tsx = 1.02;
        ty = 0.006;
        break;
      case "angry":
        tsx = 1.03;
        tsy = 0.97;
        tx = Math.sin(t * 55) * 0.004;
        break;
      case "surprised":
        tsy = 1.06;
        tsx = 0.96;
        break;
      case "proud":
        tsy = 1.04;
        break;
      default:
        break;
    }

    // 低心情：垮一点
    tsy *= 1 - 0.03 * moodSad;

    // 身体朝视线方向微倾
    const lean = state === "idle" || state === "talk" || state === "happy" ? 1 : 0;
    trot += this.gx.x * 0.03 * lean;
    tx += this.gx.x * 0.012 * lean;

    // 拖动：钟摆 + 拉伸
    if (dragging) {
      const vx = input.dragVx;
      const vy = input.dragVy;
      trot = clamp(-vx * 0.0003, -0.5, 0.5) + Math.sin(t * 31) * 0.015;
      const sp = Math.hypot(vx, vy);
      tsy = 1 + Math.min(0.16, sp * 0.00008);
      tsx = 1 - (tsy - 1) * 0.7;
      ty = clamp(-vy * 0.00006, -0.1, 0.1);
      tx = clamp(-vx * 0.00002, -0.05, 0.05);
      this.rot.k = 110;
      this.rot.c = 6;
      this.by = 0;
      this.bvy = 0;
    } else {
      this.rot.k = 150;
      this.rot.c = 9.5;
    }

    // 长按：越按越扁
    if (input.press > 0 && !dragging) {
      tsy = 1 - 0.3 * input.press;
      tsx = 1 + 0.2 * input.press;
      tx += Math.sin(t * 60) * 0.003 * input.press;
    }

    this.sx.t = tsx + this.fSx;
    this.sy.t = tsy + this.fSy;
    this.rot.t = trot + this.fRot;
    this.px.t = tx + this.fX;
    this.yo.t = ty + this.fY;
    this.dots.t = state === "think" ? 1 : 0;

    // ── 积分
    const n = Math.max(1, Math.ceil(dt * 120));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.sx.step(h);
      this.sy.step(h);
      this.rot.step(h);
      this.px.step(h);
      this.yo.step(h);
      this.gx.step(h);
      this.gy.step(h);
      this.dots.step(h);
      this.eyes.step(h);
      if (!dragging) {
        this.bvy += GRAVITY * h;
        this.by += this.bvy * h;
        if (this.by >= 0) {
          const v = this.bvy;
          this.by = 0;
          if (v > 0.6) {
            const imp = Math.min(v, 5.5);
            this.sy.kick(-imp * 0.75);
            this.sx.kick(imp * 0.55);
            this.bvy = v > 1.2 ? -v * 0.26 : 0;
          } else {
            this.bvy = 0;
          }
        }
      }
    }
    // 身体弹簧限幅，防止数值爆炸
    this.sx.x = clamp(this.sx.x, 0.3, 1.8);
    this.sy.x = clamp(this.sy.x, 0.3, 1.8);

    // ── 位置派生量
    const bodyY = this.by + this.yo.x;
    const bx = L.cx + this.px.x * S;
    const by = L.groundY + bodyY * S;
    const H = (meta.bottom + meta.top) * S * this.sy.x;
    this.headX = bx;
    this.headY = by - H;
    this.eyeX = bx + this.eo.outGX * meta.rx * S;
    this.eyeY = by - meta.bottom * S * this.sy.x + meta.faceY * S;

    // ── 粒子发射（状态驱动）
    if (state === "sleep" || state === "sleepy") {
      if (now > this.nextZ) {
        this.nextZ = now + (state === "sleep" ? 1700 : 2600);
        this.particles.emit(
          "z",
          this.headX + S * 0.22,
          this.headY + S * 0.2,
          S * 0.11,
          10,
          -17,
          2.4,
        );
      }
    }
    if (state === "angry" && now > this.nextPuff) {
      this.nextPuff = now + 650;
      const side = Math.random() < 0.5 ? -1 : 1;
      this.particles.emit(
        "puff",
        this.headX + side * S * 0.3,
        this.headY + S * 0.12,
        S * 0.045,
        side * 8,
        -26,
        0.75,
      );
    }
    if (state === "sad" && now > this.nextTear) {
      this.nextTear = now + 1300;
      this.particles.emit(
        "tear",
        this.eyeX + S * 0.09,
        this.eyeY + S * 0.1,
        S * 0.03,
        0,
        4,
        1.1,
      );
    }
    if (state === "love" && now > this.nextHeart) {
      this.nextHeart = now + 520;
      this.particles.hearts(this.headX, this.headY + S * 0.15, S * 0.08, 1);
    }

    this.particles.update(dt);

    // ── 决定帧率
    const energy =
      this.sx.energy() +
      this.sy.energy() +
      this.rot.energy() +
      this.px.energy() +
      this.yo.energy();
    const fast =
      dragging ||
      this.fFast ||
      this.by < -0.004 ||
      Math.abs(this.bvy) > 0.1 ||
      energy > 0.25 ||
      state === "dizzy" ||
      state === "talk" ||
      this.introPending;
    const blinkSoon =
      now - this.blinkAt < 220 || now > this.nextBlink - 90 || now > this.nextSac - 90;
    const mid =
      energy > 0.09 ||
      this.eyes.moving() ||
      this.particles.count > 0 ||
      this.gx.energy() + this.gy.energy() > 0.02 ||
      this.dots.x > 0.02 ||
      blinkSoon ||
      this.introAlpha < 1 ||
      state === "listen";
    this.level = fast ? 2 : mid ? 1 : 0;
  }

  // ── 绘制 ────────────────────────────────────────

  draw(input: RenderInput) {
    const now = performance.now();
    const { cfg } = input;
    const dpr = window.devicePixelRatio || 1;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (w <= 0 || h <= 0) return;
    if (
      this.canvas.width !== Math.floor(w * dpr) ||
      this.canvas.height !== Math.floor(h * dpr)
    ) {
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
    }
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;

    const L = petLayout(w, h, cfg, input.playMode, this.layout);
    if (this.introPending) this.runIntro(now);

    let dt = this.lastT ? (now - this.lastT) / 1000 : 1 / 60;
    if (dt > 0.25) dt = 1 / 60;
    dt = clamp(dt, 0.001, 0.05);
    this.lastT = now;
    this.update(dt, now, input);
    this.updateAccent(cfg.bodyColor);

    const meta = SHAPE_META[cfg.shape] ?? SHAPE_META.circle;
    const S = L.size;
    const t = now / 1000;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const bodyY = this.by + this.yo.x;
    const bx = L.cx + this.px.x * S;
    const by = L.groundY + bodyY * S;
    const alpha = cfg.opacity * this.introAlpha;
    const air = clamp(-bodyY / 0.6, 0, 1);

    // 接触阴影：贴在脚底上方一点，又扁又淡，不跟菜单抢位置
    {
      const sw = S * SHADOW_W[cfg.shape] * (1 + (this.sx.x - 1) * 0.5) * (1 - air * 0.35);
      const sh = S * 0.038 * (1 - air * 0.3);
      const sy = L.groundY - 3;
      const sx = L.cx + this.px.x * S * 0.55;
      ctx.fillStyle = "#000";
      ctx.globalAlpha = 0.035 * (1 - air * 0.6) * this.introAlpha;
      ctx.beginPath();
      ctx.ellipse(sx, sy, sw * 1.15, sh * 1.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.05 * (1 - air * 0.6) * this.introAlpha;
      ctx.beginPath();
      ctx.ellipse(sx, sy, sw, sh, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    const ocx = bx;
    const ocy = by - meta.bottom * S * this.sy.x;
    if (this.orbitP >= 0) this.drawOrbit(ctx, ocx, ocy, S, t, false);

    // 身体
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(this.rot.x);
    ctx.scale(this.sx.x * this.fFlip, this.sy.x);
    ctx.translate(0, -meta.bottom * S);
    if (this.fSpin !== 0) ctx.rotate(this.fSpin);

    ctx.globalAlpha = alpha;
    ctx.fillStyle = cfg.bodyColor;
    ctx.beginPath();
    bodyPath(ctx, cfg.shape, S, t);
    ctx.fill();

    // 眼睛
    const eo = this.eo;
    eo.size = S;
    eo.faceY = meta.faceY;
    eo.rx = meta.rx;
    eo.ry = meta.ry;
    eo.gapMul = meta.gapMul;
    eo.eyeMul = meta.eyeMul;
    eo.liveX = this.gx.x;
    eo.liveY = this.gy.x;
    eo.color = cfg.eyeColor;
    eo.time = t;
    const bt = (now - this.blinkAt) / 150;
    eo.lid = bt >= 0 && bt < 1 ? 1 - 0.9 * (1 - Math.abs(2 * bt - 1)) : 1;
    if (input.state === "dragged") {
      eo.jitterX = Math.sin(t * 37) * S * 0.004;
      eo.jitterY = Math.cos(t * 41) * S * 0.004;
    } else {
      eo.jitterX = 0;
      eo.jitterY = 0;
    }
    drawEyes(ctx, this.eyes.val, eo, alpha);
    ctx.restore();

    if (this.orbitP >= 0) this.drawOrbit(ctx, ocx, ocy, S, t, true);

    if (this.dots.x > 0.02) this.drawThinkDots(ctx, S, t);

    this.particles.draw(ctx, dpr, this.accent);
  }

  private drawThinkDots(
    ctx: CanvasRenderingContext2D,
    S: number,
    t: number,
  ) {
    const k = clamp(this.dots.x, 0, 1.2);
    const cx = this.headX - S * 0.2;
    const cy = this.headY - S * 0.1;
    ctx.fillStyle = this.accent;
    for (let i = 0; i < 3; i++) {
      const a = t * 3.4 + i * 2.094;
      const x = cx + Math.cos(a) * S * 0.1;
      const y = cy + Math.sin(a) * S * 0.04 + Math.sin(t * 5 + i) * S * 0.012;
      const r = S * 0.034 * (0.8 + 0.25 * Math.sin(a)) * k;
      ctx.globalAlpha = clamp(k, 0, 1);
      ctx.beginPath();
      ctx.arc(x, y, Math.max(0.1, r), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  /** Grok「done」：彩色椭圆轨道，后半在身体后、前半在身体前。 */
  private drawOrbit(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    S: number,
    t: number,
    front: boolean,
  ) {
    const p = this.orbitP;
    const env = envelope(p, 0.12, 0.22);
    if (env <= 0.01) return;
    const grow = 0.82 + 0.18 * easeInOutCubic(Math.min(1, p * 4));
    const N = 26;
    const tail = 4.8;
    ctx.lineCap = "round";
    for (let r = 0; r < ORBIT_N; r++) {
      const ang = ORBIT_ANG[r]!;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const rx = ORBIT_RX[r]! * S * grow;
      const ry = ORBIT_RY[r]! * S * grow;
      const head = t * ORBIT_SPEED[r]! + r * 2.1;
      const dir = ORBIT_SPEED[r]! > 0 ? 1 : -1;
      ctx.strokeStyle = ORBIT_COLORS[r]!;
      let lx = 0;
      let ly = 0;
      for (let j = 0; j <= N; j++) {
        const th = head - dir * (j / N) * tail;
        const ex = Math.cos(th) * rx;
        const ey = Math.sin(th) * ry;
        const x = cx + ex * ca - ey * sa;
        const y = cy + ex * sa + ey * ca;
        if (j > 0) {
          const isFront = Math.sin(th) > 0;
          if (isFront === front) {
            const f = 1 - j / N;
            ctx.globalAlpha = env * (0.45 + 0.55 * f);
            ctx.lineWidth = S * 0.05 * (0.4 + 0.6 * f);
            ctx.beginPath();
            ctx.moveTo(lx, ly);
            ctx.lineTo(x, y);
            ctx.stroke();
          }
        }
        lx = x;
        ly = y;
      }
    }
    ctx.globalAlpha = 1;
  }
}

// ── 设置页预览 ──────────────────────────────────────

let previewEyes: EyeRig | null = null;
const previewEo = makeEyeDrawCtx();

/** 在小画布上画出静态的宠物（默认视线：微微朝右上），用于主题卡片 / 设置预览。 */
export function drawPetPreview(canvas: HTMLCanvasElement, cfg: PetConfig) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || Number(canvas.getAttribute("width")) || 56;
  const h = canvas.clientHeight || Number(canvas.getAttribute("height")) || 56;
  if (
    canvas.width !== Math.floor(w * dpr) ||
    canvas.height !== Math.floor(h * dpr)
  ) {
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  if (!previewEyes) previewEyes = new EyeRig();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const meta = SHAPE_META[cfg.shape] ?? SHAPE_META.circle;
  const S = Math.min(w, h) * 0.78 * meta.mul;
  const y0 = h / 2 - ((meta.bottom - meta.top) * S) / 2;
  ctx.save();
  ctx.translate(w / 2, y0);
  ctx.fillStyle = cfg.bodyColor;
  ctx.beginPath();
  bodyPath(ctx, cfg.shape, S, 0);
  ctx.fill();

  const eo = previewEo;
  eo.size = S;
  eo.faceY = meta.faceY;
  eo.rx = meta.rx;
  eo.ry = meta.ry;
  eo.gapMul = meta.gapMul;
  eo.eyeMul = meta.eyeMul;
  eo.liveX = REST_GAZE_X;
  eo.liveY = REST_GAZE_Y;
  eo.color = cfg.eyeColor;
  eo.lid = 1;
  eo.time = 0;
  eo.jitterX = 0;
  eo.jitterY = 0;
  drawEyes(ctx, previewEyes.val, eo, 1);
  ctx.restore();
}