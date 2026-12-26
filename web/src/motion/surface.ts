/** A surface that moves along one axis: the pushed screen, the sheet. */

import type { RefObject } from "preact";

import { spring } from "./spring.js";

export type Axis = "x" | "y";

/** The surface's place in px, and the spring that moves it. */
export class Surface {
  at = 0;
  /** Stops it where it is. */
  stop: () => void = () => undefined;
  constructor(
    private readonly ref: RefObject<HTMLElement | null>,
    private readonly axis: Axis,
  ) {}

  /** At home it has no transform, so what is fixed inside stays fixed. */
  set = (at: number) => {
    this.at = at;
    const el = this.ref.current;
    if (el === null) return;
    const move = this.axis === "x" ? "translateX" : "translateY";
    el.style.transform = at === 0 ? "" : `${move}(${String(at)}px)`;
  };

  size(): number {
    const el = this.ref.current;
    return (this.axis === "x" ? el?.offsetWidth : el?.offsetHeight) ?? 0;
  }

  go(to: number, v = 0, done?: () => void) {
    this.stop();
    const from = { x: this.at, v };
    this.stop = spring({ from, to, set: this.set, ...(done && { done }) });
  }
}
