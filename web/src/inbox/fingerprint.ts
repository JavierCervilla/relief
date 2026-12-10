/**
 * The fingerprint of an approval hash (brief RELE-37 §6.1): 32 ticks, one
 * per byte of the sha256, each as tall as the byte's 3 high bits (0..7),
 * and the first 8 hex digits in two groups. The web only draws the hash
 * the desk gave; it never computes one.
 */

export const TICKS = 32;

/** The 32 tick levels of `hash` (64 hex); none for anything else. */
export function fingerprintLevels(hash: string): number[] {
  if (!/^[0-9a-f]{64}$/.test(hash)) return [];
  const levels: number[] = [];
  for (let i = 0; i < TICKS; i += 1) {
    levels.push(Number.parseInt(hash.slice(i * 2, i * 2 + 2), 16) >> 5);
  }
  return levels;
}

/** `bc3d d894`: what a person reads next to the ticks. */
export function fingerprintLabel(hash: string): string {
  return `${hash.slice(0, 4)} ${hash.slice(4, 8)}`;
}
