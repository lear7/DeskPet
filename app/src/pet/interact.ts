import type { PetFSM } from "./fsm";
import { clamp } from "./spring";
import { isTauri } from "./tauri";

export interface InteractHandles {
  /** 光标在窗口内的逻辑坐标（来自本地指针或 Rust 的 cursor-moved），cursorAt = 时间戳 */
  cursorX: number;
  cursorY: number;
  cursorAt: number;
  dragging: boolean;
  /** 窗口拖动速度（逻辑 px/s） */
  dragVx: number;
  dragVy: number;
  /** 按下时刻，0 = 没按；长按进度用 getPress() 取 */
  pressAt: number;
  pressMoved: boolean;
  /** 最近一次收到窗口 moved 的时间 */
  dragLastMove: number;
}

export function makeHandles(): InteractHandles {
  return {
    cursorX: 0,
    cursorY: 0,
    cursorAt: 0,
    dragging: false,
    dragVx: 0,
    dragVy: 0,
    pressAt: 0,
    pressMoved: false,
    dragLastMove: 0,
  };
}

export type InteractCallbacks = {
  onDragStart: () => void;
  /** 返回 true 表示已处理（例如工作模式切换到玩耍），不再播放默认跳转圈 */
  onDoubleClick?: () => boolean;
  /** 指针是否在宠物身上（摸头判定用）；缺省视为在 */
  hitTest?: (x: number, y: number) => boolean;
  onHover?: () => void;
};

const DRAG_MOVE_PX = 8;
const LONG_PRESS_MS = 600;
const DOUBLE_CLICK_MS = 320;
const DRAG_END_QUIET_MS = 180;
const PAT_WINDOW_MS = 1200;
const PAT_RUN_PX = 14;
const PAT_REVERSALS = 4;

/** 长按挤压进度 0..1：超过 600ms 后约 1 秒压到最扁。 */
export function getPress(h: InteractHandles, now: number): number {
  if (!h.pressAt || h.pressMoved || h.dragging) return 0;
  return clamp((now - h.pressAt - LONG_PRESS_MS) / 1000, 0, 1);
}

/** 每帧调用：拖动速度衰减，并在窗口停止移动 ~180ms 后结束拖动。 */
export function updateDrag(h: InteractHandles, fsm: PetFSM, now: number) {
  if (!h.dragging) return;
  const quiet = now - h.dragLastMove;
  if (quiet > 50) {
    h.dragVx *= 0.82;
    h.dragVy *= 0.82;
  }
  if (quiet > DRAG_END_QUIET_MS) {
    h.dragging = false;
    h.dragVx = 0;
    h.dragVy = 0;
    fsm.endDrag();
  }
}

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
  let downX = 0;
  let downY = 0;
  let lastClickAt = 0;
  let lastClickX = 0;
  let lastClickY = 0;

  // 摸头：无按键时左右来回
  let patDir = 0;
  let patRunStart = 0;
  let patLastX = 0;
  const patRev = new Float64Array(8);
  let patIdx = 0;

  let dragArmedUntil = 0;
  let prevPX = 0;
  let prevPY = 0;
  let winLastX = 0;
  let winLastY = 0;
  let winHave = false;

  const startDrag = (now: number) => {
    handles.dragging = true;
    handles.dragLastMove = now;
    dragArmedUntil = now + 2500;
    fsm.startDrag();
    cb.onDragStart();
  };

  const resetPat = () => {
    patDir = 0;
    patRev.fill(0);
  };

  const trackPat = (x: number, y: number, now: number) => {
    if (cb.hitTest && !cb.hitTest(x, y)) {
      resetPat();
      patLastX = x;
      return;
    }
    const d = x - patLastX;
    patLastX = x;
    if (Math.abs(d) < 0.5) return;
    const s = d > 0 ? 1 : -1;
    if (patDir === 0) {
      patDir = s;
      patRunStart = x - d;
      return;
    }
    if (s !== patDir) {
      if (Math.abs(x - d - patRunStart) >= PAT_RUN_PX) {
        patRev[patIdx++ % patRev.length] = now;
        let n = 0;
        for (let i = 0; i < patRev.length; i++) {
          if (now - patRev[i]! < PAT_WINDOW_MS) n++;
        }
        if (n >= PAT_REVERSALS) {
          resetPat();
          fsm.pat();
        }
      } else {
        // 抖动太短，不算一次来回
        patRev.fill(0);
      }
      patDir = s;
      patRunStart = x - d;
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    const now = performance.now();
    handles.cursorX = e.clientX;
    handles.cursorY = e.clientY;
    handles.cursorAt = now;

    if (!(e.buttons & 1)) {
      if (!cb.hitTest || cb.hitTest(e.clientX, e.clientY)) fsm.wake();
      trackPat(e.clientX, e.clientY, now);
      return;
    }
    resetPat();

    const dx = e.clientX - downX;
    const dy = e.clientY - downY;
    if (
      !handles.pressMoved &&
      dx * dx + dy * dy > DRAG_MOVE_PX * DRAG_MOVE_PX
    ) {
      handles.pressMoved = true;
    }
    if (handles.pressMoved && now - downAt > 40 && !handles.dragging) {
      startDrag(now);
    }
    // 浏览器预览里窗口不会动，用指针位移模拟拖动速度
    if (handles.dragging && !isTauri) {
      const dts = Math.max(0.004, (now - handles.dragLastMove) / 1000);
      handles.dragVx += ((e.clientX - prevPX) / dts - handles.dragVx) * 0.35;
      handles.dragVy += ((e.clientY - prevPY) / dts - handles.dragVy) * 0.35;
      handles.dragLastMove = now;
    }
    prevPX = e.clientX;
    prevPY = e.clientY;
  };

  const onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    downAt = performance.now();
    downX = e.clientX;
    downY = e.clientY;
    handles.pressAt = downAt;
    handles.pressMoved = false;
    resetPat();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  const onUp = (e: PointerEvent) => {
    const now = performance.now();
    const held = handles.pressAt ? now - handles.pressAt : 0;
    const wasMoved = handles.pressMoved;
    handles.pressAt = 0;
    handles.pressMoved = false;

    if (handles.dragging) {
      // 系统拖动开始时 webview 可能触发 pointercancel，此时由 onMoved 静止判定收尾
      if (e.type === "pointerup" || !isTauri) {
        handles.dragging = false;
        handles.dragVx = 0;
        handles.dragVy = 0;
        dragArmedUntil = 0;
        fsm.endDrag();
      }
    } else if (e.type === "pointerup" && e.button === 0 && !wasMoved && held > 0) {
      if (held > LONG_PRESS_MS) {
        fsm.boing(clamp((held - LONG_PRESS_MS) / 1000, 0, 1));
        lastClickAt = 0;
      } else {
        const near =
          Math.abs(e.clientX - lastClickX) < 28 &&
          Math.abs(e.clientY - lastClickY) < 28;
        if (lastClickAt && now - lastClickAt < DOUBLE_CLICK_MS && near) {
          lastClickAt = 0;
          if (!cb.onDoubleClick?.()) fsm.doubleClick();
        } else {
          lastClickAt = now;
          lastClickX = e.clientX;
          lastClickY = e.clientY;
          fsm.poke();
        }
      }
    }

    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  const onEnter = () => {
    fsm.wake();
    cb.onHover?.();
  };

  const onLeave = () => {
    resetPat();
  };

  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);
  canvas.addEventListener("pointerenter", onEnter);
  canvas.addEventListener("pointerleave", onLeave);

  // 窗口被系统拖动时 webview 可能收不到 pointerup，靠 onMoved 推算速度与结束
  let unlistenMoved: (() => void) | null = null;
  let disposed = false;
  if (isTauri) {
    void import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) =>
        getCurrentWindow().onMoved(({ payload }) => {
          const now = performance.now();
          const dpr = window.devicePixelRatio || 1;
          if (winHave && now - handles.dragLastMove < 400) {
            const dts = Math.max(0.004, (now - handles.dragLastMove) / 1000);
            const vx = (payload.x - winLastX) / dpr / dts;
            const vy = (payload.y - winLastY) / dpr / dts;
            handles.dragVx += (vx - handles.dragVx) * 0.35;
            handles.dragVy += (vy - handles.dragVy) * 0.35;
          }
          winLastX = payload.x;
          winLastY = payload.y;
          winHave = true;
          if (!handles.dragging && now < dragArmedUntil) {
            handles.dragging = true;
            fsm.startDrag();
          }
          if (handles.dragging) {
            handles.dragLastMove = now;
            dragArmedUntil = now + 2500;
          }
        }),
      )
      .then((un) => {
        if (disposed) un();
        else unlistenMoved = un;
      })
      .catch(() => {
        /* ignore */
      });
  }

  return () => {
    disposed = true;
    unlistenMoved?.();
    canvas.removeEventListener("pointermove", onPointerMove);
    canvas.removeEventListener("pointerdown", onDown);
    canvas.removeEventListener("pointerup", onUp);
    canvas.removeEventListener("pointercancel", onUp);
    canvas.removeEventListener("pointerenter", onEnter);
    canvas.removeEventListener("pointerleave", onLeave);
  };
}
