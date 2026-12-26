/** A finger holding a surface: where it took it and how fast it goes. */

export interface Grab {
  id: number;
  /** The pointer and the surface when the finger took it. */
  start: number;
  at: number;
  last: number;
  time: number;
  v: number;
}

export const take = (
  id: number, point: number, at: number, time: number,
): Grab => ({ id, start: point, at, last: point, time, v: 0 });

/** The finger's position and speed, smoothed over the last moves. */
export function follow(grab: Grab, point: number, time: number): Grab {
  const ms = Math.max(1, time - grab.time);
  const v = (0.6 * (point - grab.last) * 1000) / ms + 0.4 * grab.v;
  return { ...grab, last: point, time, v };
}

/** Where the surface goes; past home it resists instead of following. */
export function placed({ at, start, last }: Grab): number {
  const to = at + last - start;
  return to < 0 ? to * 0.12 : to;
}
