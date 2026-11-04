import type { PetConfig, PetShape } from "./config";
import type { PetState } from "./fsm";

export interface RenderInput {
  cfg: PetConfig;
  state: PetState;
  time: number;
  lookX: number;
  lookY: number;
  mouthOpen: number;
  dragging: boolean;
  playMode: boolean;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function bodyPath(
  ctx: CanvasRenderingContext2D,
  shape: PetShape,
  cx: number,
  cy: number,
  size: number,
) {
  const half = size / 2;
  ctx.beginPath();
  switch (shape) {
    case "circle":
      ctx.arc(cx, cy, half, 0, Math.PI * 2);
      break;
    case "oval":
      ctx.ellipse(cx, cy, half * 0.78, half, 0, 0, Math.PI * 2);
      break;
    case "capsule":
      roundRect(ctx, cx - half * 0.72, cy - half, size * 0.72, size, half);
      break;
    case "bot":
      roundRect(ctx, cx - half * 0.78, cy - half * 0.92, size * 0.78, size * 0.92, size * 0.12);
      break;
    case "hexagon": {
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i - Math.PI / 6;
        const x = cx + Math.cos(a) * half;
        const y = cy + Math.sin(a) * half;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      break;
    }
    case "diamond":
      ctx.moveTo(cx, cy - half);
      ctx.lineTo(cx + half * 0.78, cy);
      ctx.lineTo(cx, cy + half);
      ctx.lineTo(cx - half * 0.78, cy);
      ctx.closePath();
      break;
    case "heart": {
      const top = cy - half * 0.35;
      ctx.moveTo(cx, cy + half * 0.85);
      ctx.bezierCurveTo(
        cx + half * 1.15,
        cy + half * 0.15,
        cx + half * 0.95,
        top - half * 0.35,
        cx,
        top + half * 0.15,
      );
      ctx.bezierCurveTo(
        cx - half * 0.95,
        top - half * 0.35,
        cx - half * 1.15,
        cy + half * 0.15,
        cx,
        cy + half * 0.85,
      );
      break;
    }
    case "star": {
      const spikes = 5;
      const outer = half;
      const inner = half * 0.45;
      for (let i = 0; i < spikes * 2; i++) {
        const r = i % 2 === 0 ? outer : inner;
        const a = (Math.PI * i) / spikes - Math.PI / 2;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      break;
    }
    case "bean": {
      ctx.moveTo(cx - half * 0.55, cy - half * 0.55);
      ctx.bezierCurveTo(
        cx + half * 0.2,
        cy - half * 1.05,
        cx + half * 1.05,
        cy - half * 0.2,
        cx + half * 0.55,
        cy + half * 0.55,
      );
      ctx.bezierCurveTo(
        cx - half * 0.15,
        cy + half * 1.05,
        cx - half * 1.05,
        cy + half * 0.25,
        cx - half * 0.55,
        cy - half * 0.55,
      );
      break;
    }
    case "cloud": {
      const bumps: [number, number, number][] = [
        [cx, cy - half * 0.18, half * 0.48],
        [cx - half * 0.4, cy + half * 0.05, half * 0.4],
        [cx + half * 0.38, cy + half * 0.08, half * 0.36],
        [cx - half * 0.62, cy - half * 0.02, half * 0.28],
        [cx + half * 0.58, cy, half * 0.26],
      ];
      for (const [x, y, r] of bumps) {
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, Math.PI * 2);
      }
      break;
    }
    case "teardrop": {
      ctx.moveTo(cx, cy - half);
      ctx.bezierCurveTo(
        cx + half * 1.05,
        cy - half * 0.2,
        cx + half * 0.85,
        cy + half * 0.7,
        cx,
        cy + half,
      );
      ctx.bezierCurveTo(
        cx - half * 0.85,
        cy + half * 0.7,
        cx - half * 1.05,
        cy - half * 0.2,
        cx,
        cy - half,
      );
      break;
    }
    case "squircle":
    default:
      roundRect(ctx, cx - half, cy - half, size, size, size * 0.32);
      break;
  }
}

function drawGlow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string,
  alpha: number,
) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function eyeStyle(state: PetState, blink: number) {
  if (state === "sleep" || blink > 0.7) return "closed";
  if (state === "happy") return "happy";
  if (state === "dizzy") return "dizzy";
  if (state === "listen" || state === "poked") return "wide";
  if (state === "talk") return "happy";
  return "normal";
}

export class PetRenderer {
  private blinkPhase = 0;
  private nextBlink = 0;

  constructor(private canvas: HTMLCanvasElement) {}

  private scheduleBlink(time: number) {
    if (time > this.nextBlink) {
      this.blinkPhase = time;
      this.nextBlink = time + 2200 + Math.random() * 3500;
    }
  }

  draw(input: RenderInput) {
    const { cfg, state, time, lookX, lookY, mouthOpen, dragging, playMode } =
      input;
    const dpr = window.devicePixelRatio || 1;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (
      this.canvas.width !== Math.floor(w * dpr) ||
      this.canvas.height !== Math.floor(h * dpr)
    ) {
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
    }

    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const breath = 1 + Math.sin(time / 900) * 0.018;
    // Leave room for legs + optional HUD so the pet is never clipped.
    const size = Math.min(w, h) * (playMode ? 0.48 : 0.55) * cfg.scale * breath;
    const cx = w / 2;
    const cy = h * (playMode ? 0.38 : 0.46);

    this.scheduleBlink(time);
    const blinkT = Math.max(0, 1 - (time - this.blinkPhase) / 140);
    const style = eyeStyle(state, blinkT);

    ctx.save();
    ctx.globalAlpha = cfg.opacity;

    // soft shadow
    ctx.fillStyle = "rgba(0,0,0,0.18)";
    ctx.beginPath();
    ctx.ellipse(cx, cy + size * 0.58, size * 0.38, size * 0.08, 0, 0, Math.PI * 2);
    ctx.fill();

    // body
    bodyPath(ctx, cfg.shape, cx, cy, size);
    const bodyGrad = ctx.createLinearGradient(cx, cy - size / 2, cx, cy + size / 2);
    bodyGrad.addColorStop(0, shade(cfg.bodyColor, 28));
    bodyGrad.addColorStop(1, cfg.bodyColor);
    ctx.fillStyle = bodyGrad;
    ctx.fill();

    // subtle rim
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.lineWidth = 2;
    bodyPath(ctx, cfg.shape, cx, cy, size);
    ctx.stroke();

    // antenna
    ctx.strokeStyle = shade(cfg.bodyColor, 40);
    ctx.lineWidth = Math.max(2, size * 0.03);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(cx, cy - size * 0.48);
    ctx.lineTo(cx, cy - size * 0.62);
    ctx.stroke();
    ctx.fillStyle = cfg.eyeColor;
    ctx.beginPath();
    ctx.arc(cx, cy - size * 0.66, size * 0.045, 0, Math.PI * 2);
    ctx.fill();
    drawGlow(ctx, cx, cy - size * 0.66, size * 0.12, cfg.eyeColor, 0.35);

    // eyes
    const eyeY = cy - size * 0.06;
    const eyeSpread = size * 0.18;
    const lookClampX = Math.max(-1, Math.min(1, lookX)) * size * 0.035;
    const lookClampY = Math.max(-1, Math.min(1, lookY)) * size * 0.03;
    this.drawEye(ctx, cx - eyeSpread + lookClampX, eyeY + lookClampY, size, cfg, style, time, -1);
    this.drawEye(ctx, cx + eyeSpread + lookClampX, eyeY + lookClampY, size, cfg, style, time, 1);

    // mouth
    if (cfg.showMouth) {
      const my = cy + size * 0.18;
      ctx.strokeStyle = "rgba(255,255,255,0.35)";
      ctx.lineWidth = Math.max(2, size * 0.025);
      ctx.lineCap = "round";
      ctx.beginPath();
      if (state === "sleep") {
        ctx.moveTo(cx - size * 0.05, my);
        ctx.lineTo(cx + size * 0.05, my);
      } else if (state === "happy" || mouthOpen > 0.15) {
        const open = state === "talk" ? 0.4 + mouthOpen * 0.5 : 0.35;
        ctx.arc(cx, my - size * 0.02, size * 0.08 * (0.7 + open), 0.15 * Math.PI, 0.85 * Math.PI);
      } else if (state === "dizzy") {
        ctx.moveTo(cx - size * 0.06, my);
        ctx.quadraticCurveTo(cx, my + size * 0.04, cx + size * 0.06, my);
      } else {
        ctx.moveTo(cx - size * 0.04, my);
        ctx.quadraticCurveTo(cx, my + size * 0.02, cx + size * 0.04, my);
      }
      ctx.stroke();
    }

    // legs
    const legSwing = dragging ? Math.sin(time / 80) * size * 0.06 : 0;
    ctx.strokeStyle = shade(cfg.bodyColor, 20);
    ctx.lineWidth = Math.max(3, size * 0.05);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(cx - size * 0.16, cy + size * 0.42);
    ctx.lineTo(cx - size * 0.2 - legSwing, cy + size * 0.62);
    ctx.moveTo(cx + size * 0.16, cy + size * 0.42);
    ctx.lineTo(cx + size * 0.2 + legSwing, cy + size * 0.62);
    ctx.stroke();

    // sleep Zzz
    if (state === "sleep") {
      ctx.fillStyle = "rgba(255,255,255,0.55)";
      ctx.font = `${Math.floor(size * 0.14)}px "Segoe UI", sans-serif`;
      const z = 0.5 + 0.5 * Math.sin(time / 400);
      ctx.fillText("z", cx + size * 0.32, cy - size * 0.2 - z * 10);
      ctx.fillText("z", cx + size * 0.42, cy - size * 0.34 - z * 14);
    }

    ctx.restore();
  }

  private drawEye(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    size: number,
    cfg: PetConfig,
    style: string,
    time: number,
    side: number,
  ) {
    const r = size * (style === "wide" ? 0.095 : 0.08);
    drawGlow(ctx, x, y, r * 2.4, cfg.eyeColor, 0.45);

    if (style === "closed") {
      ctx.strokeStyle = cfg.eyeColor;
      ctx.lineWidth = Math.max(2, size * 0.02);
      ctx.beginPath();
      ctx.moveTo(x - r * 0.9, y);
      ctx.quadraticCurveTo(x, y + r * 0.35, x + r * 0.9, y);
      ctx.stroke();
      return;
    }

    if (style === "happy") {
      ctx.strokeStyle = cfg.eyeColor;
      ctx.lineWidth = Math.max(2.5, size * 0.028);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(x, y + r * 0.35, r * 0.95, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
      return;
    }

    if (style === "dizzy") {
      ctx.strokeStyle = cfg.eyeColor;
      ctx.lineWidth = Math.max(2, size * 0.02);
      ctx.beginPath();
      const spin = time / 120 * side;
      for (let i = 0; i < 2; i++) {
        const a0 = spin + i * Math.PI;
        ctx.moveTo(x + Math.cos(a0) * r * 0.2, y + Math.sin(a0) * r * 0.2);
        ctx.arc(x, y, r * 0.85, a0, a0 + 1.6);
      }
      ctx.stroke();
      return;
    }

    ctx.fillStyle = cfg.eyeColor;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.beginPath();
    ctx.arc(x - r * 0.28, y - r * 0.28, r * 0.28, 0, Math.PI * 2);
    ctx.fill();
  }
}

function shade(hex: string, amount: number): string {
  const n = hex.replace("#", "");
  const full =
    n.length === 3
      ? n
          .split("")
          .map((c) => c + c)
          .join("")
      : n;
  const num = parseInt(full, 16);
  const r = Math.min(255, ((num >> 16) & 255) + amount);
  const g = Math.min(255, ((num >> 8) & 255) + amount);
  const b = Math.min(255, (num & 255) + amount);
  return `rgb(${r},${g},${b})`;
}
