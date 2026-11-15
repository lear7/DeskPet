import type { PetShape } from "./config";

/** 单位：相对身体尺寸 size。y 向下为正，原点在形状中心。 */
export interface ShapeMeta {
  /** 形状整体缩放，让各形状视觉重量接近 */
  mul: number;
  /** 中心到底边 */
  bottom: number;
  /** 中心到顶边 */
  top: number;
  /** 脸的基准纵向位置 */
  faceY: number;
  /** 视线横向 / 纵向可偏移范围 */
  rx: number;
  ry: number;
  gapMul: number;
  eyeMul: number;
}

export const SHAPE_META: Record<PetShape, ShapeMeta> = {
  circle: { mul: 1, bottom: 0.5, top: 0.5, faceY: -0.01, rx: 0.27, ry: 0.22, gapMul: 1, eyeMul: 1 },
  oval: { mul: 1, bottom: 0.4, top: 0.4, faceY: -0.03, rx: 0.27, ry: 0.11, gapMul: 1, eyeMul: 0.95 },
  squircle: { mul: 0.98, bottom: 0.47, top: 0.47, faceY: -0.02, rx: 0.23, ry: 0.19, gapMul: 1, eyeMul: 1 },
  pill: { mul: 1.1, bottom: 0.25, top: 0.25, faceY: 0, rx: 0.3, ry: 0.04, gapMul: 1, eyeMul: 0.8 },
  triangle: { mul: 1.14, bottom: 0.4, top: 0.5, faceY: 0.07, rx: 0.14, ry: 0.09, gapMul: 0.86, eyeMul: 0.88 },
  hexagon: { mul: 0.98, bottom: 0.5, top: 0.5, faceY: -0.02, rx: 0.19, ry: 0.17, gapMul: 0.95, eyeMul: 0.95 },
  cloud: { mul: 1.1, bottom: 0.3, top: 0.45, faceY: -0.04, rx: 0.2, ry: 0.07, gapMul: 0.95, eyeMul: 0.88 },
  teardrop: { mul: 1, bottom: 0.5, top: 0.52, faceY: 0.09, rx: 0.14, ry: 0.1, gapMul: 0.88, eyeMul: 0.9 },
  blob: { mul: 1, bottom: 0.46, top: 0.46, faceY: -0.02, rx: 0.23, ry: 0.19, gapMul: 1, eyeMul: 1 },
};

function roundRectC(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** 预分配缓冲，绘制循环里不产生垃圾。 */
const BLOB_N = 18;
const blobPts = new Float32Array(BLOB_N * 2);
const polyPts = new Float32Array(12);

/** 圆角多边形：顶点来自 polyPts（x,y 交替）。 */
function roundedPolygon(ctx: CanvasRenderingContext2D, n: number, r: number) {
  const lx = polyPts[(n - 1) * 2]!;
  const ly = polyPts[(n - 1) * 2 + 1]!;
  ctx.moveTo((lx + polyPts[0]!) / 2, (ly + polyPts[1]!) / 2);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const vx = polyPts[i * 2]!;
    const vy = polyPts[i * 2 + 1]!;
    ctx.arcTo(vx, vy, (vx + polyPts[j * 2]!) / 2, (vy + polyPts[j * 2 + 1]!) / 2, r);
  }
  ctx.closePath();
}

function puff(
  ctx: CanvasRenderingContext2D,
  S: number,
  t: number,
  x: number,
  y: number,
  r: number,
  ph: number,
) {
  const rr =
    r * (1 + Math.sin(t * 1.8) * 0.012 + Math.sin(t * 2.3 + ph) * 0.012) * S;
  ctx.moveTo(x * S + rr, y * S);
  ctx.arc(x * S, y * S, rr, 0, Math.PI * 2);
}

/**
 * 以原点为形状中心的路径。S = 像素尺寸，t = 秒（blob/cloud 轻微形变用）。
 * 不写 beginPath，调用方自己负责。
 */
export function bodyPath(
  ctx: CanvasRenderingContext2D,
  shape: PetShape,
  S: number,
  t: number,
) {
  switch (shape) {
    case "circle":
      ctx.moveTo(S * 0.5, 0);
      ctx.arc(0, 0, S * 0.5, 0, Math.PI * 2);
      break;
    case "oval":
      ctx.moveTo(S * 0.52, 0);
      ctx.ellipse(0, 0, S * 0.52, S * 0.4, 0, 0, Math.PI * 2);
      break;
    case "squircle":
      roundRectC(ctx, -S * 0.47, -S * 0.47, S * 0.94, S * 0.94, S * 0.3);
      break;
    case "pill":
      roundRectC(ctx, -S * 0.5, -S * 0.25, S, S * 0.5, S * 0.25);
      break;
    case "triangle": {
      polyPts[0] = 0;
      polyPts[1] = -S * 0.5;
      polyPts[2] = S * 0.5;
      polyPts[3] = S * 0.4;
      polyPts[4] = -S * 0.5;
      polyPts[5] = S * 0.4;
      roundedPolygon(ctx, 3, S * 0.2);
      break;
    }
    case "hexagon": {
      const R = S * 0.5;
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i - Math.PI / 2;
        polyPts[i * 2] = Math.cos(a) * R;
        polyPts[i * 2 + 1] = Math.sin(a) * R;
      }
      roundedPolygon(ctx, 6, S * 0.11);
      break;
    }
    case "cloud": {
      puff(ctx, S, t, -0.3, -0.03, 0.22, 0);
      puff(ctx, S, t, -0.08, -0.19, 0.26, 1.3);
      puff(ctx, S, t, 0.2, -0.13, 0.24, 2.1);
      puff(ctx, S, t, 0.37, 0.05, 0.17, 3.2);
      roundRectC(ctx, -S * 0.5, 0, S, S * 0.3, S * 0.15);
      break;
    }
    case "teardrop": {
      ctx.moveTo(-S * 0.03, -S * 0.46);
      ctx.quadraticCurveTo(0, -S * 0.52, S * 0.03, -S * 0.46);
      ctx.bezierCurveTo(S * 0.13, -S * 0.3, S * 0.4, -S * 0.12, S * 0.4, S * 0.1);
      ctx.arc(0, S * 0.1, S * 0.4, 0, Math.PI);
      ctx.bezierCurveTo(-S * 0.4, -S * 0.12, -S * 0.13, -S * 0.3, -S * 0.03, -S * 0.46);
      ctx.closePath();
      break;
    }
    case "blob": {
      for (let i = 0; i < BLOB_N; i++) {
        const a = (i / BLOB_N) * Math.PI * 2;
        const r =
          0.445 +
          0.03 * Math.sin(2 * a + 0.6 + t * 0.9) +
          0.022 * Math.sin(3 * a + 1.7 - t * 1.15) +
          0.008 * Math.sin(5 * a + 0.3 + t * 1.6);
        blobPts[i * 2] = Math.cos(a) * r * S;
        blobPts[i * 2 + 1] = Math.sin(a) * r * S;
      }
      ctx.moveTo(blobPts[0]!, blobPts[1]!);
      for (let i = 0; i < BLOB_N; i++) {
        const i0 = (i - 1 + BLOB_N) % BLOB_N;
        const i2 = (i + 1) % BLOB_N;
        const i3 = (i + 2) % BLOB_N;
        ctx.bezierCurveTo(
          blobPts[i * 2]! + (blobPts[i2 * 2]! - blobPts[i0 * 2]!) / 6,
          blobPts[i * 2 + 1]! + (blobPts[i2 * 2 + 1]! - blobPts[i0 * 2 + 1]!) / 6,
          blobPts[i2 * 2]! - (blobPts[i3 * 2]! - blobPts[i * 2]!) / 6,
          blobPts[i2 * 2 + 1]! - (blobPts[i3 * 2 + 1]! - blobPts[i * 2 + 1]!) / 6,
          blobPts[i2 * 2]!,
          blobPts[i2 * 2 + 1]!,
        );
      }
      ctx.closePath();
      break;
    }
    default:
      ctx.moveTo(S * 0.5, 0);
      ctx.arc(0, 0, S * 0.5, 0, Math.PI * 2);
  }
}
