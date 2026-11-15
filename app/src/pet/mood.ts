/** 心情值 0–100，持久化到 localStorage；被摸被玩上升，没人理会缓慢下降。 */

const KEY = "desk-pet-mood";
const START = 70;
const FLOOR = 8;
/** 无人理会时每分钟下降多少 */
const DECAY_PER_MIN = 0.25;
/** 关机期间的衰减更慢，且不会掉到 35 以下 */
const OFFLINE_DECAY_PER_MIN = 0.03;
const OFFLINE_FLOOR = 35;

let mood = START;
let dirty = false;
let lastSave = 0;
let lastDecay = 0;

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return;
    const j = JSON.parse(raw) as { v?: number; t?: number };
    if (typeof j.v === "number") {
      mood = Math.max(0, Math.min(100, j.v));
      if (typeof j.t === "number") {
        const mins = Math.max(0, (Date.now() - j.t) / 60000);
        const decayed = mood - mins * OFFLINE_DECAY_PER_MIN;
        mood = Math.max(Math.min(mood, OFFLINE_FLOOR), decayed);
      }
    }
  } catch {
    /* ignore */
  }
}
load();

function save(force = false) {
  const now = performance.now();
  if (!force && now - lastSave < 5000) return;
  lastSave = now;
  dirty = false;
  try {
    localStorage.setItem(KEY, JSON.stringify({ v: mood, t: Date.now() }));
  } catch {
    /* ignore */
  }
}

export function getMood(): number {
  return mood;
}

export function addMood(delta: number) {
  mood = Math.max(0, Math.min(100, mood + delta));
  dirty = true;
  save();
}

/** 每帧调用即可；idleMs = 距离上次互动的毫秒数。 */
export function moodTick(now: number, idleMs: number) {
  if (lastDecay === 0) lastDecay = now;
  const dt = now - lastDecay;
  lastDecay = now;
  // 超过 90 秒没人理才开始掉心情
  if (idleMs > 90_000 && mood > FLOOR) {
    mood = Math.max(FLOOR, mood - (dt / 60000) * DECAY_PER_MIN);
    dirty = true;
  }
  if (dirty) save();
}

window.addEventListener("beforeunload", () => save(true));
