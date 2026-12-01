/** Reads the fences of a text the way an attacker would have to: only from what is in front of them. */

import { beginMarker, endMarker } from "../../src/desk/fence.js";

/** Every nonce used by a begin marker, in order. */
export function noncesOf(text: string): string[] {
  return [...text.matchAll(/----- BEGIN UNTRUSTED CONTENT ([0-9a-f]+) -----/g)].map((m) => m[1] ?? "");
}

/** The text split by the fences of `nonce`: what lies outside them, and each inside, in order. */
export function splitFences(text: string, nonce: string): { outside: string; inside: string[] } {
  const begin = beginMarker(nonce);
  const end = endMarker(nonce);
  let outside = "";
  const inside: string[] = [];
  let rest = text;
  for (let b = rest.indexOf(begin); b >= 0; b = rest.indexOf(begin)) {
    const e = rest.indexOf(end, b);
    if (e < 0) throw new Error("a fence that never closes");
    outside += rest.slice(0, b);
    inside.push(rest.slice(b + begin.length, e));
    rest = rest.slice(e + end.length);
  }
  if (rest.includes(end)) throw new Error("an end marker outside any fence");
  return { outside: outside + rest, inside };
}
