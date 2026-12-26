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

/** How far the thumb can move, and where it is now, in px. */
export interface Track {
  travel: number;
  at: number;
}

/**
 * `measure` is read when the drag starts: a thumb on its way back is taken
 * from where it is, not from the start of the track.
 */
export function useSlide(
  onDone: () => void,
  disabled: boolean,
  measure: () => Track,
) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const onPointerDown = (e: PointerEvent) => {
    if (disabled || !e.isPrimary) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const { travel, at } = measure();
    const progress = slideProgress(at, travel);
    setDrag({ id: e.pointerId, x0: e.clientX - at, travel, progress });
  };
  const handlers = { onPointerDown, ...follow(drag, setDrag, onDone) };
  return { progress: drag?.progress ?? null, handlers };
}
