/**
 * Slide to decide: a pointer drags the thumb along the track and lets go
 * near its end to decide (`slide.ts`). The keyboard holds instead.
 */

import { useState } from "preact/hooks";

import { slideDecides, slideProgress } from "./slide.js";

interface Drag {
  x0: number;
  travel: number;
  progress: number;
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
    setDrag({ x0: e.clientX, travel: travel(), progress: 0 });
  };
  const onPointerMove = (e: PointerEvent) => {
    if (drag === null) return;
    const progress = slideProgress(e.clientX - drag.x0, drag.travel);
    setDrag({ ...drag, progress });
  };
  const onPointerUp = () => {
    if (drag !== null && slideDecides(drag.progress)) onDone();
    setDrag(null);
  };
  const handlers = {
    onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp,
  };
  return { progress: drag?.progress ?? null, handlers };
}
