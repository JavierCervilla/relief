/**
 * A spring from the value on screen, with the finger's speed (skill
 * `apple-design`): critically damped, so it never overshoots. A pure step,
 * and the loop that runs it on the frame clock until it is stopped.
 */

export interface Motion {
  /** Px from the start, and px per second. */
  x: number;
  v: number;
}

const RESPONSE_S = 0.35;
const MAX_FRAME_S = 0.032;
const SUBSTEPS = 4;

/** `motion` after `seconds` of being pulled to `to`. */
export function springStep(
  motion: Motion, to: number, seconds: number,
): Motion {
  const w = (2 * Math.PI) / RESPONSE_S;
  const h = Math.min(MAX_FRAME_S, seconds) / SUBSTEPS;
  let { x, v } = motion;
  for (let i = 0; i < SUBSTEPS; i += 1) {
    v += (-w * w * (x - to) - 2 * w * v) * h;
    x += v * h;
  }
  return { x, v };
}

export const settled = (motion: Motion, to: number): boolean =>
  Math.abs(motion.x - to) < 0.5 && Math.abs(motion.v) < 10;

/** Where a flick at `v` px/s comes to rest, as a scroll would. */
export function landing(x: number, v: number, rate = 0.99): number {
  return x + ((v / 1000) * rate) / (1 - rate);
}

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

interface Run {
  from: Motion;
  to: number;
  set: (x: number) => void;
  done?: () => void;
}

/** Springs to `to`; returns what stops it where it is. */
export function spring({ from, to, set, done }: Run): () => void {
  let motion = from;
  let last = performance.now();
  let frame = 0;
  const step = (now: number) => {
    motion = springStep(motion, to, Math.max(0, now - last) / 1000);
    last = now;
    const end = calm() || settled(motion, to);
    set(end ? to : motion.x);
    if (end) done?.();
    else frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  return () => cancelAnimationFrame(frame);
}
