/** 粒子池：预分配，不在每帧产生对象。位置为窗口逻辑像素。 */

export type ParticleKind =
  | "heart"
  | "sparkle"
  | "z"
  | "note"
  | "bang"
  | "question"
  | "sweat"
  | "tear"
  | "puff";

const KIND_ID: Record<ParticleKind, number> = {
  heart: 1,
  sparkle: 2,
  z: 3,
  note: 4,
  bang: 5,
  question: 6,
  sweat: 7,
  tear: 8,
  puff: 9,
};

const MAX = 80;

const COLOR_ACCENT = 0;
const COLOR_PINK = 1;
const COLOR_GOLD = 2;
const COLOR_BLUE = 3;
const COLORS = ["#000", "#FF5C8A", "#FFC83D", "#59B8FF"];

export class ParticleSystem {
  private alive = new Uint8Array(MAX);
  private kind = new Uint8Array(MAX);
  private color = new Uint8Array(MAX);
  private x = new Float32Array(MAX);
  private y = new Float32Array(MAX);
  private vx = new Float32Array(MAX);
  private vy = new Float32Array(MAX);
  private rot = new Float32Array(MAX);
  private vrot = new Float32Array(MAX);
  private age = new Float32Array(MAX);
  private life = new Float32Array(MAX);
  private size = new Float32Array(MAX);
  private phase = new Float32Array(MAX);
  private cursor = 0;
  count = 0;

  /** 返回槽位；池满则覆盖最旧的。 */
  private alloc(): number {
    for (let n = 0; n < MAX; n++) {
      const i = (this.cursor + n) % MAX;
      if (!this.alive[i]) {
        this.cursor = (i + 1) % MAX;
        return i;
      }
    }
    const i = this.cursor;
    this.cursor = (i + 1) % MAX;
    return i;
  }

  emit(
    kind: ParticleKind,
    x: number,
    y: number,
    size: number,
    vx = 0,
    vy = 0,
    life = 1.2,
    color = -1,
  ) {
    const i = this.alloc();
    const k = KIND_ID[kind];
    this.alive[i] = 1;
    this.kind[i] = k;
    this.color[i] =
      color >= 0
        ? color
        : k === 1
          ? COLOR_PINK
          : k === 2
            ? COLOR_GOLD
            : k === 8
              ? COLOR_BLUE
              : COLOR_ACCENT;
    this.x[i] = x;
    this.y[i] = y;
    this.vx[i] = vx;
    this.vy[i] = vy;
    this.rot[i] = 0;
    this.vrot[i] = 0;
    this.age[i] = 0;
    this.life[i] = life;
    this.size[i] = size;
    this.phase[i] = Math.random() * 6.28;
    if (k === 2) this.vrot[i] = (Math.random() - 0.5) * 3;
    if (k === 4) this.vrot[i] = (Math.random() - 0.5) * 0.6;
    if (k === 3) this.rot[i] = -0.15;
  }

  hearts(x: number, y: number, size: number, n: number) {
    for (let i = 0; i < n; i++) {
      this.emit(
        "heart",
        x + (Math.random() - 0.5) * size * 3.2,
        y,
        size * (0.8 + Math.random() * 0.5),
        (Math.random() - 0.5) * 14,
        -(34 + Math.random() * 26),
        1.3 + Math.random() * 0.5,
      );
    }
  }

  sparkles(x: number, y: number, radius: number, size: number, n: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = radius * (0.7 + Math.random() * 0.5);
      this.emit(
        "sparkle",
        x + Math.cos(a) * d * 0.5,
        y + Math.sin(a) * d * 0.5,
        size * (0.7 + Math.random() * 0.7),
        Math.cos(a) * 40,
        Math.sin(a) * 40,
        0.55 + Math.random() * 0.35,
      );
    }
  }

  clear() {
    this.alive.fill(0);
    this.count = 0;
  }

  update(dt: number) {
    let n = 0;
    for (let i = 0; i < MAX; i++) {
      if (!this.alive[i]) continue;
      this.age[i] = this.age[i]! + dt;
      if (this.age[i]! >= this.life[i]!) {
        this.alive[i] = 0;
        continue;
      }
      n++;
      const k = this.kind[i]!;
      const a = this.age[i]!;
      if (k === 1 || k === 3 || k === 4) {
        this.x[i] =
          this.x[i]! + (this.vx[i]! + Math.sin(a * 4 + this.phase[i]!) * 10) * dt;
      } else if (k === 8 || k === 7) {
        this.vy[i] = this.vy[i]! + 90 * dt;
        this.x[i] = this.x[i]! + this.vx[i]! * dt;
      } else if (k !== 5 && k !== 6) {
        this.x[i] = this.x[i]! + this.vx[i]! * dt;
        this.vx[i] = this.vx[i]! * (1 - Math.min(1, 3 * dt));
        this.vy[i] = this.vy[i]! * (1 - Math.min(1, 3 * dt));
      }
      this.y[i] = this.y[i]! + this.vy[i]! * dt;
      this.rot[i] = this.rot[i]! + this.vrot[i]! * dt;
    }
    this.count = n;
  }

  draw(ctx: CanvasRenderingContext2D, dpr: number, accent: string) {
    if (this.count === 0) return;
    for (let i = 0; i < MAX; i++) {
      if (!this.alive[i]) continue;
      const k = this.kind[i]!;
      const p = this.age[i]! / this.life[i]!;
      const a = this.age[i]!;
      let alpha = p > 0.7 ? 1 - (p - 0.7) / 0.3 : 1;
      let sc = this.size[i]!;
      let rot = this.rot[i]!;
      // 出现时的弹出缩放
      const pop = Math.min(1, a / 0.14);
      const overshoot = 1 + Math.sin(pop * Math.PI) * 0.35;
      sc *= (pop < 1 ? pop * overshoot : 1);
      if (k === 2) sc *= 0.55 + 0.45 * Math.abs(Math.sin(a * 14 + this.phase[i]!));
      if (k === 3) sc *= 1 + p * 0.5;
      if (k === 9) {
        sc *= 0.6 + p * 1.4;
        alpha *= 0.55;
      }
      if (k === 5 || k === 6) rot += Math.sin(a * 22) * 0.12 * (1 - p);
      if (alpha <= 0.01 || sc <= 0.1) continue;

      const cs = Math.cos(rot) * sc * dpr;
      const sn = Math.sin(rot) * sc * dpr;
      ctx.setTransform(cs, sn, -sn, cs, this.x[i]! * dpr, this.y[i]! * dpr);
      ctx.globalAlpha = alpha;
      const col = this.color[i]!;
      const c = col === COLOR_ACCENT ? accent : COLORS[col]!;
      ctx.fillStyle = c;
      ctx.strokeStyle = c;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      switch (k) {
        case 1:
          ctx.moveTo(0, 0.85);
          ctx.bezierCurveTo(-1.15, 0.1, -0.7, -0.95, 0, -0.35);
          ctx.bezierCurveTo(0.7, -0.95, 1.15, 0.1, 0, 0.85);
          ctx.fill();
          break;
        case 2:
          ctx.moveTo(0, -1);
          ctx.quadraticCurveTo(0.14, -0.14, 1, 0);
          ctx.quadraticCurveTo(0.14, 0.14, 0, 1);
          ctx.quadraticCurveTo(-0.14, 0.14, -1, 0);
          ctx.quadraticCurveTo(-0.14, -0.14, 0, -1);
          ctx.fill();
          break;
        case 3:
          ctx.lineWidth = 0.3;
          ctx.moveTo(-0.6, -0.6);
          ctx.lineTo(0.6, -0.6);
          ctx.lineTo(-0.6, 0.6);
          ctx.lineTo(0.6, 0.6);
          ctx.stroke();
          break;
        case 4:
          ctx.ellipse(-0.3, 0.65, 0.4, 0.28, -0.45, 0, Math.PI * 2);
          ctx.fill();
          ctx.beginPath();
          ctx.lineWidth = 0.17;
          ctx.moveTo(0.06, 0.58);
          ctx.lineTo(0.06, -0.85);
          ctx.quadraticCurveTo(0.2, -0.45, 0.7, -0.35);
          ctx.stroke();
          break;
        case 5:
          ctx.lineWidth = 0.38;
          ctx.moveTo(0, -0.85);
          ctx.lineTo(0, 0.25);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(0, 0.78, 0.22, 0, Math.PI * 2);
          ctx.fill();
          break;
        case 6:
          ctx.lineWidth = 0.32;
          ctx.arc(0, -0.4, 0.5, Math.PI * 1.02, Math.PI * 2.45);
          ctx.lineTo(0, 0.2);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(0, 0.78, 0.2, 0, Math.PI * 2);
          ctx.fill();
          break;
        case 7:
        case 8:
          ctx.moveTo(0, -1);
          ctx.quadraticCurveTo(0.95, 0.15, 0, 0.9);
          ctx.quadraticCurveTo(-0.95, 0.15, 0, -1);
          ctx.fill();
          break;
        default:
          ctx.arc(0, 0, 1, 0, Math.PI * 2);
          ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
}
