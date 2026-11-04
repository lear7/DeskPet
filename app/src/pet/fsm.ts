export type PetState =
  | "idle"
  | "happy"
  | "poked"
  | "dizzy"
  | "dragged"
  | "listen"
  | "talk"
  | "sleep";

type Listener = (state: PetState, prev: PetState) => void;

export class PetFSM {
  state: PetState = "idle";
  private until = 0;
  private lastInteract = performance.now();
  private clicks: number[] = [];
  private listeners: Listener[] = [];
  private sleepAfterMs = 180_000;

  onChange(fn: Listener) {
    this.listeners.push(fn);
  }

  private set(next: PetState, durationMs = 0) {
    if (next === this.state && durationMs === 0) return;
    const prev = this.state;
    this.state = next;
    this.until = durationMs > 0 ? performance.now() + durationMs : 0;
    if (next !== "sleep" && next !== "idle") {
      this.lastInteract = performance.now();
    }
    for (const fn of this.listeners) fn(next, prev);
  }

  poke() {
    const now = performance.now();
    this.clicks = this.clicks.filter((t) => now - t < 2000);
    this.clicks.push(now);
    if (this.clicks.length >= 5) {
      this.clicks = [];
      this.set("dizzy", 2200);
      return;
    }
    this.set("happy", 1400);
  }

  startDrag() {
    this.set("dragged");
  }

  endDrag() {
    this.set("happy", 900);
  }

  listen() {
    this.set("listen");
  }

  talk(ms = 2000) {
    this.set("talk", ms);
  }

  wake() {
    this.lastInteract = performance.now();
    if (this.state === "sleep") this.set("happy", 1000);
  }

  tick(now = performance.now()) {
    if (this.until && now >= this.until) {
      this.until = 0;
      this.set("idle");
    }
    if (
      this.state === "idle" &&
      now - this.lastInteract > this.sleepAfterMs
    ) {
      this.set("sleep");
    }
  }
}
