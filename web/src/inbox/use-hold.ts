/**
 * The hold machine (`hold.ts`) on a real clock: a frame loop while held,
 * `onDone` once when the hold completes, then back to idle.
 */

import { useEffect, useRef } from "preact/hooks";

import { IDLE, press, release, tick, type Hold } from "./hold.js";
import { useLatest, useMirror } from "./use-latest.js";

export interface HoldControl {
  hold: Hold;
  start: () => void;
  stop: () => void;
}

export function useHold(onDone: () => void, disabled: boolean): HoldControl {
  const { value: hold, ref: state, set } = useMirror<Hold>(IDLE);
  const frame = useRef(0);
  const done = useLatest(onDone);
  const loop = () => {
    const next = tick(state.current, performance.now());
    if (next.kind === "holding") frame.current = requestAnimationFrame(loop);
    set(next.kind === "done" ? IDLE : next);
    if (next.kind === "done") done.current();
  };
  const start = () => {
    if (disabled || state.current.kind === "holding") return;
    set(press(state.current, performance.now()));
    frame.current = requestAnimationFrame(loop);
  };
  const stop = () => {
    cancelAnimationFrame(frame.current);
    set(release(state.current));
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  return { hold, start, stop };
}

/** A primary press holds; letting go, leaving or losing focus stops. */
export function holdPointer(control: Pick<HoldControl, "start" | "stop">) {
  const { start, stop } = control;
  return {
    onPointerDown: (e: PointerEvent) => void (e.button === 0 && start()),
    onPointerUp: stop,
    onPointerLeave: stop,
    onPointerCancel: stop,
    onBlur: stop,
    onContextMenu: (e: MouseEvent) => e.preventDefault(),
  };
}
