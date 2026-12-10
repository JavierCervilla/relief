/**
 * Slide to decide, on touch screens (RELE-37, fourth pass): the thumb has
 * to travel almost the whole track; short of that it goes back.
 */

export const SLIDE_DONE = 0.9;

/** How far along the track a drag of `dx` px is, 0..1. */
export function slideProgress(dx: number, travel: number): number {
  if (travel <= 0) return 0;
  return Math.min(1, Math.max(0, dx / travel));
}

/** Whether letting go at `progress` decides. */
export function slideDecides(progress: number): boolean {
  return progress >= SLIDE_DONE;
}
