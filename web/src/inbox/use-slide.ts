/**
 * Slide to decide: a pointer drags the thumb along the track and lets go
 * near its end to decide (`slide.ts`). The keyboard holds instead.
 */

import { useState } from "preact/hooks";

import { slideDecides, slideProgress } from "./slide.js";

interface Drag {
  /** The pointer that took the thumb: only it moves, decides or cancels. */
  id: number;
  x0: number;
  travel: number;
  progress: number;
}

type SetDrag = (drag: Drag | null) => void;

/** Moving, letting go and cancelling, from the pointer that took the thumb. */
function follow(drag: Drag | null, setDrag: SetDrag, onDone: () => void) {
  const mine = (e: PointerEvent): Drag | null =>
    drag !== null && e.pointerId === drag.id ? drag : null;
  const onPointerMove = (e: PointerEvent) => {
    const d = mine(e);
    if (d === null) return;
    setDrag({ ...d, progress: slideProgress(e.clientX - d.x0, d.travel) });
  };
  const onPointerUp = (e: PointerEvent) => {
    const d = mine(e);
    if (d === null) return;
    if (slideDecides(d.progress)) onDone();
    setDrag(null);
  };
  /** A cancelled pointer never decides: the thumb goes back. */
  const onPointerCancel = (e: PointerEvent) => {
    if (mine(e) !== null) setDrag(null);
  };
  return { onPointerMove, onPointerUp, onPointerCancel };
}

/** `travel` is how far the thumb can move, read when the drag starts. */
export function useSlide(
  onDone: () => void,
  disabled: boolean,
  travel: () => number,
) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const onPointerDown = (e: PointerEvent) => {
    if (disabled || !e.isPrimary) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    setDrag({ id: e.pointerId, x0, travel: travel(), progress: 0 });
  };
  const handlers = { onPointerDown, ...follow(drag, setDrag, onDone) };
  return { progress: drag?.progress ?? null, handlers };
}
