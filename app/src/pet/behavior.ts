import type { IdleActivity } from "./config";
import type { PetAction, PetFSM } from "./fsm";
import { getMood } from "./mood";

interface Candidate {
  action: PetAction;
  weight: number;
}

/** 活动等级 → 间隔倍数（越大越安静） */
const INTERVAL_MUL: Record<IdleActivity, number> = {
  off: 0,
  low: 2,
  normal: 1,
  high: 0.5,
};

const BASE_WEIGHTS: Partial<Record<PetAction, number>> = {
  lookAround: 22,
  stretch: 8,
  yawn: 6,
  hum: 8,
  hop: 10,
  spin: 5,
  shiver: 4,
  peekL: 5,
  peekR: 5,
  doze: 5,
};

/** 这些动作会占用多久，之后才能排下一个（毫秒）。 */
const DURATION: Partial<Record<PetAction, number>> = {
  lookAround: 2600,
  stretch: 1600,
  yawn: 2000,
  hum: 3200,
  hop: 800,
  spin: 1100,
  shiver: 1400,
  peekL: 2000,
  peekR: 2000,
  doze: 2800,
  sigh: 2000,
};

/** 闲置行为调度器：每 6–18 秒按心情、时间、困倦程度选一个小动作。 */
export class Behavior {
  private nextAt = 0;
  private cand: Candidate[] = [];

  constructor(
    private fsm: PetFSM,
    private getActivity: () => IdleActivity,
    private isPlayMode: () => boolean,
  ) {
    for (const key of Object.keys(BASE_WEIGHTS) as PetAction[]) {
      this.cand.push({ action: key, weight: 0 });
    }
    this.cand.push({ action: "sigh", weight: 0 });
  }

  private schedule(now: number, extra = 0) {
    const mul = INTERVAL_MUL[this.getActivity()];
    if (mul === 0) {
      this.nextAt = now + 5000;
      return;
    }
    this.nextAt = now + extra + (6000 + Math.random() * 12000) * mul;
  }

  update(now: number) {
    if (this.nextAt === 0) this.schedule(now, 2500);
    if (now < this.nextAt) return;
    if (INTERVAL_MUL[this.getActivity()] === 0) {
      this.schedule(now);
      return;
    }
    // 只在安静的 idle 时动；忙时往后推一小会儿
    if (this.fsm.state !== "idle") {
      this.nextAt = now + 2000;
      return;
    }

    const action = this.pick(now);
    if (action) {
      this.fsm.act(action);
      this.schedule(now, DURATION[action] ?? 1500);
    } else {
      this.schedule(now);
    }
  }

  private pick(now: number): PetAction | null {
    const mood = getMood();
    const hour = new Date().getHours();
    let drowsy = this.fsm.drowsiness(now);
    if (hour >= 22 || hour < 6) drowsy = Math.min(1, drowsy + 0.35);
    const calm = 1 - drowsy * 0.85;
    const play = this.isPlayMode();
    const happy = mood > 70 ? 1.6 : 1;
    const down = mood < 30;

    let total = 0;
    for (const c of this.cand) {
      let w = BASE_WEIGHTS[c.action] ?? 0;
      switch (c.action) {
        case "yawn":
          w *= 1 + drowsy * 5;
          break;
        case "doze":
          w *= 1 + drowsy * 7;
          break;
        case "stretch":
          w *= 1 + drowsy * 2;
          break;
        case "hop":
          w *= calm * happy * (play ? 1 : 0.2) * (down ? 0.3 : 1);
          break;
        case "spin":
          w *= calm * happy * (play ? 1 : 0) * (down ? 0.2 : 1);
          break;
        case "hum":
          w *= calm * happy * (play ? 1 : 0.4) * (down ? 0.2 : 1);
          break;
        case "shiver":
          w *= down ? 1.8 : 1;
          break;
        case "sigh":
          w = down ? 26 : mood < 45 ? 5 : 0;
          break;
        default:
          break;
      }
      c.weight = w;
      total += w;
    }
    if (total <= 0) return null;
    let r = Math.random() * total;
    for (const c of this.cand) {
      r -= c.weight;
      if (r <= 0) return c.action;
    }
    return this.cand[0]!.action;
  }
}
