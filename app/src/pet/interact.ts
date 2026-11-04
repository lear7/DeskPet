import type { PetFSM } from "./fsm";

export interface InteractHandles {
  lookX: number;
  lookY: number;
  dragging: boolean;
}

export type InteractCallbacks = {
  onDragStart: () => void;
  /** Long-press without moving — start 学我说话. */
  onHoldTalkStart?: () => void;
  /** Release after hold-talk. */
  onHoldTalkEnd?: () => void;
  /** True while hold-talk recording (skip poke). */
  isHoldTalking?: () => boolean;
};

const HOLD_TALK_MS = 380;
const DRAG_MOVE_PX = 10;

export function bindInteract(
  canvas: HTMLCanvasElement,
  fsm: PetFSM,
  handles: InteractHandles,
  callbacks: InteractCallbacks | (() => void),
): () => void {
  const cb: InteractCallbacks =
    typeof callbacks === "function"
      ? { onDragStart: callbacks }
      : callbacks;

  let downAt = 0;
  let moved = false;
  let holdTimer: number | null = null;
  let holdTalkStarted = false;
  let downX = 0;
  let downY = 0;

  const clearHoldTimer = () => {
    if (holdTimer != null) {
      window.clearTimeout(holdTimer);
      holdTimer = null;
    }
  };

  const onMove = (e: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height * 0.45;
    handles.lookX = (e.clientX - cx) / (rect.width * 0.35);
    handles.lookY = (e.clientY - cy) / (rect.height * 0.35);
    fsm.wake();
  };

  const onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    downAt = performance.now();
    moved = false;
    holdTalkStarted = false;
    downX = e.clientX;
    downY = e.clientY;
    canvas.setPointerCapture(e.pointerId);

    clearHoldTimer();
    holdTimer = window.setTimeout(() => {
      if (moved || handles.dragging) return;
      holdTalkStarted = true;
      cb.onHoldTalkStart?.();
    }, HOLD_TALK_MS);
  };

  const onPointerMove = (e: PointerEvent) => {
    onMove(e);
    if (!(e.buttons & 1)) return;

    const dx = e.clientX - downX;
    const dy = e.clientY - downY;
    if (!moved && dx * dx + dy * dy > DRAG_MOVE_PX * DRAG_MOVE_PX) {
      moved = true;
      clearHoldTimer();
      if (holdTalkStarted) {
        // Cancel talk if user starts dragging.
        holdTalkStarted = false;
        cb.onHoldTalkEnd?.();
      }
    }

    if (moved && !holdTalkStarted && performance.now() - downAt > 60) {
      if (!handles.dragging) {
        handles.dragging = true;
        fsm.startDrag();
        cb.onDragStart();
      }
    }
  };

  const onUp = (e: PointerEvent) => {
    clearHoldTimer();
    const wasHoldTalk = holdTalkStarted || !!cb.isHoldTalking?.();
    holdTalkStarted = false;

    if (wasHoldTalk) {
      cb.onHoldTalkEnd?.();
    } else if (handles.dragging) {
      handles.dragging = false;
      fsm.endDrag();
    } else if (!moved && performance.now() - downAt < HOLD_TALK_MS + 80) {
      fsm.poke();
    }

    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  const onLeave = () => {
    handles.lookX *= 0.2;
    handles.lookY *= 0.2;
  };

  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);
  canvas.addEventListener("pointerleave", onLeave);

  return () => {
    clearHoldTimer();
    canvas.removeEventListener("pointermove", onPointerMove);
    canvas.removeEventListener("pointerdown", onDown);
    canvas.removeEventListener("pointerup", onUp);
    canvas.removeEventListener("pointercancel", onUp);
    canvas.removeEventListener("pointerleave", onLeave);
  };
}
