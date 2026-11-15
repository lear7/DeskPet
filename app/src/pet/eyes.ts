import type { PetState } from "./fsm";
import { clamp } from "./spring";

/**
 * 参数化眼睛：所有表情都是这组参数的目标值，用弹簧补间过渡，不做硬切换。
 * 长度单位均为相对身体尺寸的比例；W 为横向宽、H 为纵向高（旋转前）。
 */
export const E_W = 0;
export const E_H = 1;
export const E_ROT = 2;
export const E_SLANT = 3; // 左右镜像倾斜，正 = 内八（生气），负 = 垂眼（难过）
export const E_ROUND = 4;
export const E_OX = 5;
export const E_OY = 6;
export const E_GAP = 7;
export const E_ARC = 8; // ^ ^ 权重
export const E_HEART = 9;
export const E_SPIRAL = 10;
export const E_GK = 11; // 跟随实时视线的权重
export const E_GX = 12; // 固定视线偏移
export const E_GY = 13;
export const E_N = 14;

export type EyeMode = PetState | "worry" | "closed";

// W, H, ROT, SLANT, ROUND, OX, OY, GAP, ARC, HEART, SPIRAL, GK, GX, GY
const MODES: Record<EyeMode, number[]> = {
  idle: [0.078, 0.185, -0.06, 0, 1, 0, 0, 0.2, 0, 0, 0, 1, 0, 0],
  happy: [0.07, 0.19, 0, 0, 1, 0, 0.012, 0.21, 1, 0, 0, 0.3, 0, 0],
  poked: [0.07, 0.19, 0, 0, 1, 0, 0.012, 0.21, 1, 0, 0, 0.3, 0, 0],
  love: [0.15, 0.14, 0, 0, 1, 0, 0.005, 0.22, 0, 1, 0, 0.3, 0, 0],
  surprised: [0.12, 0.12, 0, 0, 1, 0, -0.005, 0.22, 0, 0, 0, 0.6, 0, 0],
  sad: [0.066, 0.135, 0, -0.5, 1, 0, 0.04, 0.2, 0, 0, 0, 0, 0, 0.45],
  angry: [0.08, 0.125, 0, 0.55, 0.85, 0, 0.005, 0.17, 0, 0, 0, 0.45, 0, 0],
  proud: [0.08, 0.21, 0, 0, 1, 0, -0.01, 0.21, 1, 0, 0, 0.3, 0, 0],
  listen: [0.08, 0.22, 0, 0, 1, 0, 0, 0.19, 0, 0, 0, 0, 0, -0.05],
  think: [0.075, 0.095, 0, 0.1, 1, 0, 0, 0.19, 0, 0, 0, 0, -0.7, -0.75],
  talk: [0.08, 0.17, -0.04, 0, 1, 0, 0, 0.2, 0, 0, 0, 0.5, 0, 0],
  wait: [0.15, 0.045, 0, 0, 1, 0, 0.01, 0.22, 0, 0, 0, 0, 0, 0],
  sleepy: [0.14, 0.05, -0.04, 0, 1, 0, 0.045, 0.2, 0, 0, 0, 0.3, 0, 0],
  sleep: [0.14, 0.03, 0, 0, 1, 0, 0.075, 0.2, 0, 0, 0, 0, 0, 0.3],
  dizzy: [0.12, 0.12, 0, 0, 1, 0, 0, 0.22, 0, 0, 1, 0, 0, 0],
  dragged: [0.1, 0.14, 0, 0, 1, 0, 0, 0.22, 0, 0, 0, 0.4, 0, -0.4],
  worry: [0.07, 0.14, 0, -0.3, 1, 0, 0.02, 0.2, 0, 0, 0, 0.3, 0, 0.1],
  closed: [0.13, 0.035, 0, 0, 1, 0, 0.02, 0.2, 0, 0, 0, 0.2, 0, 0],
};

const K = new Float32Array(E_N);
const C = new Float32Array(E_N);
function setKC(idx: number[], k: number, c: number) {
  for (const i of idx) {
    K[i] = k;
    C[i] = c;
  }
}
setKC([E_W, E_H], 430, 22);
setKC([E_ROT, E_SLANT], 360, 26);
setKC([E_OX, E_OY, E_GX, E_GY], 520, 36);
setKC([E_GAP, E_ROUND, E_GK], 360, 28);
setKC([E_ARC, E_HEART, E_SPIRAL], 520, 36);

export class EyeRig {
  val = new Float32Array(E_N);
  vel = new Float32Array(E_N);
  tgt = new Float32Array(E_N);

  constructor() {
    this.setMode("idle");
    this.val.set(this.tgt);
  }

  setMode(mode: EyeMode) {
    const m = MODES[mode];
    for (let i = 0; i < E_N; i++) this.tgt[i] = m[i]!;
  }

  snap() {
    this.val.set(this.tgt);
    this.vel.fill(0);
  }

  step(dt: number) {
    const { val, vel, tgt } = this;
    for (let i = 0; i < E_N; i++) {
      vel[i] = vel[i]! + (K[i]! * (tgt[i]! - val[i]!) - C[i]! * vel[i]!) * dt;
      val[i] = val[i]! + vel[i]! * dt;
    }
  }

  /** 是否还在补间中（用来决定帧率）。 */
  moving(): boolean {
    let e = 0;
    for (let i = 0; i < E_N; i++) {
      e += Math.abs(this.tgt[i]! - this.val[i]!) + Math.abs(this.vel[i]!) * 0.1;
    }
    return e > 0.02;
  }
}

export interface EyeDrawCtx {
  size: number;
  faceY: number;
  rx: number;
  ry: number;
  gapMul: number;
  eyeMul: number;
  /** 实时视线 -1..1（身体坐标系） */
  liveX: number;
  liveY: number;
  /** 眨眼系数 1=睁开 0.1=闭 */
  lid: number;
  color: string;
  time: number;
  jitterX: number;
  jitterY: number;
  /** 输出：合成后的视线，供外部参考 */
  outGX: number;
  outGY: number;
}

export function makeEyeDrawCtx(): EyeDrawCtx {
  return {
    size: 100,
    faceY: 0,
    rx: 0.25,
    ry: 0.2,
    gapMul: 1,
    eyeMul: 1,
    liveX: 0,
    liveY: 0,
    lid: 1,
    color: "#FFFFFF",
    time: 0,
    jitterX: 0,
    jitterY: 0,
    outGX: 0,
    outGY: 0,
  };
}

function capsule(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  round: number,
) {
  const hw = w / 2;
  const hh = h / 2;
  const r = Math.min(hw, hh) * clamp(round, 0, 1);
  ctx.moveTo(-hw + r, -hh);
  ctx.arcTo(hw, -hh, hw, hh, r);
  ctx.arcTo(hw, hh, -hw, hh, r);
  ctx.arcTo(-hw, hh, -hw, -hh, r);
  ctx.arcTo(-hw, -hh, hw, -hh, r);
  ctx.closePath();
}

function heartPath(ctx: CanvasRenderingContext2D, w: number, h: number) {
  // 单位心形，宽 ≈ w，高 ≈ h
  const sx = w / 2;
  const sy = h / 2;
  ctx.moveTo(0, sy * 0.9);
  ctx.bezierCurveTo(-sx * 1.15, sy * 0.1, -sx * 0.75, -sy * 0.95, 0, -sy * 0.35);
  ctx.bezierCurveTo(sx * 0.75, -sy * 0.95, sx * 1.15, sy * 0.1, 0, sy * 0.9);
  ctx.closePath();
}

/** 以身体中心为原点绘制两只眼睛。 */
export function drawEyes(
  ctx: CanvasRenderingContext2D,
  p: Float32Array,
  o: EyeDrawCtx,
  alpha: number,
) {
  const S = o.size;
  const m = o.eyeMul;

  let gx = o.liveX * p[E_GK]! + p[E_GX]!;
  let gy = o.liveY * p[E_GK]! + p[E_GY]!;
  const gl = Math.hypot(gx, gy);
  if (gl > 1) {
    gx /= gl;
    gy /= gl;
  }
  o.outGX = gx;
  o.outGY = gy;

  // 倾斜随视线：看右 → 向左斜（\ \），看上 → 内收（/ \）
  const tilt = p[E_ROT]! - gx * 0.34;
  const slant = p[E_SLANT]! - gy * 0.1;

  const cx = gx * o.rx * S + p[E_OX]! * S + o.jitterX;
  const cy = (o.faceY + gy * o.ry + p[E_OY]!) * S + o.jitterY;
  const gap = p[E_GAP]! * o.gapMul * S;

  const wa = clamp(p[E_ARC]!, 0, 1);
  const wh = clamp(p[E_HEART]!, 0, 1);
  const ws = clamp(p[E_SPIRAL]!, 0, 1);
  const wc = clamp(1 - wa - wh - ws, 0, 1);

  const ew = Math.max(0.5, p[E_W]! * S * m);
  const eh = Math.max(0.5, p[E_H]! * S * m);

  ctx.fillStyle = o.color;
  ctx.strokeStyle = o.color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  for (let side = -1; side <= 1; side += 2) {
    const x = cx + side * gap * 0.5;
    const rot = tilt + (side < 0 ? slant : -slant);
    ctx.save();
    ctx.translate(x, cy);
    ctx.rotate(rot);

    if (wc > 0.01) {
      ctx.globalAlpha = alpha * wc;
      ctx.beginPath();
      capsule(ctx, ew, eh * o.lid, p[E_ROUND]!);
      ctx.fill();
    }
    if (wa > 0.01) {
      ctx.globalAlpha = alpha * wa;
      const r = eh * 0.3;
      ctx.lineWidth = ew * 0.95;
      ctx.beginPath();
      ctx.arc(0, r * 0.55, r, Math.PI * 1.12, Math.PI * 1.88);
      ctx.stroke();
    }
    if (wh > 0.01) {
      ctx.globalAlpha = alpha * wh;
      const pulse = 1 + Math.sin(o.time * 7) * 0.06;
      ctx.beginPath();
      heartPath(ctx, ew * pulse, eh * pulse);
      ctx.fill();
    }
    if (ws > 0.01) {
      ctx.globalAlpha = alpha * ws;
      ctx.lineWidth = Math.max(1.5, S * 0.016);
      const R = Math.max(ew, eh) * 0.5;
      const dir = side;
      ctx.beginPath();
      for (let i = 0; i <= 36; i++) {
        const a = i * 0.42 * dir + o.time * 9 * dir;
        const rr = (i / 36) * R;
        const px = Math.cos(a) * rr;
        const py = Math.sin(a) * rr;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}
