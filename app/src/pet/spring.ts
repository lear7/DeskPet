/** 阻尼弹簧：半隐式欧拉，用于身体形变与眼睛参数补间。 */
export class Spring {
  x: number;
  v = 0;
  t: number;

  constructor(
    init = 0,
    public k = 200,
    public c = 12,
  ) {
    this.x = init;
    this.t = init;
  }

  step(dt: number) {
    const a = this.k * (this.t - this.x) - this.c * this.v;
    this.v += a * dt;
    this.x += this.v * dt;
  }

  kick(v: number) {
    this.v += v;
  }

  snap(x: number) {
    this.x = x;
    this.t = x;
    this.v = 0;
  }

  /** 离目标多远（含速度），用于判断是否还在动。 */
  energy(): number {
    return Math.abs(this.t - this.x) + Math.abs(this.v) * 0.12;
  }
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/** 0→1→0 的平滑包络，带 attack/release 比例。 */
export function envelope(p: number, attack = 0.2, release = 0.25): number {
  if (p <= 0 || p >= 1) return 0;
  if (p < attack) return easeInOutCubic(p / attack);
  if (p > 1 - release) return easeInOutCubic((1 - p) / release);
  return 1;
}

export function rand(lo: number, hi: number): number {
  return lo + Math.random() * (hi - lo);
}
