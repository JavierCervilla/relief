/**
 * A surface the finger moves along one axis and that springs home when let
 * go: the pushed screen (sideways) and the bottom sheet (down). It can be
 * grabbed again in the middle of any movement, from where it is.
 */

import type { RefObject } from "preact";
import { useMemo } from "preact/hooks";

import { follow, placed, take, type Grab } from "./grab.js";
import { landing } from "./spring.js";
import { Surface, type Axis } from "./surface.js";

export interface Drag {
  /** From outside the screen to its place. */
  enter: () => void;
  /** Out of the screen, then `onOut`. */
  leave: (v?: number) => void;
  /** At its place, with nothing moving. */
  rest: () => void;
  handlers: ReturnType<typeof dragHandlers>;
}

/** The finger on the surface: take it, move it, and let it go. */
function dragHandlers(surface: Surface, axis: Axis, leave: Drag["leave"]) {
  let grab: Grab | null = null;
  const point = (e: PointerEvent) => (axis === "x" ? e.clientX : e.clientY);
  const onPointerDown = (e: PointerEvent) => {
    if (!e.isPrimary || (e.target as Element).closest("button")) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    surface.stop();
    grab = take(e.pointerId, point(e), surface.at, e.timeStamp);
  };
  const onPointerMove = (e: PointerEvent) => {
    if (grab?.id !== e.pointerId) return;
    grab = follow(grab, point(e), e.timeStamp);
    surface.set(placed(grab));
  };
  /** A cancelled touch goes home, wherever it was. */
  const letGo = (e: PointerEvent) => {
    if (grab?.id !== e.pointerId) return;
    const { v } = grab;
    grab = null;
    const out = landing(surface.at, v) > surface.size() / 2;
    if (e.type === "pointerup" && out) leave(v);
    else surface.go(0, v);
  };
  return { onPointerDown, onPointerMove, onPointerUp: letGo,
    onPointerCancel: letGo };
}

export function useDrag(
  ref: RefObject<HTMLElement | null>,
  axis: Axis,
  onOut: { readonly current: () => void },
): Drag {
  return useMemo(() => {
    const surface = new Surface(ref, axis);
    const leave = (v = 0) =>
      surface.go(surface.size(), v, () => onOut.current());
    const enter = () => {
      surface.set(surface.size());
      surface.go(0);
    };
    const rest = () => {
      surface.stop();
      surface.set(0);
    };
    return { enter, leave, rest, handlers: dragHandlers(surface, axis, leave) };
  }, [ref, axis, onOut]);
}
