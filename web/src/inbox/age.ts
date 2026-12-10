/**
 * When a unit was proposed, as a person reads it (brief RELE-37 §12):
 * relative and absolute, `3 h ago · 2026-12-03 07:02 UTC`.
 */

import type { MessageKey } from "../i18n/i18n.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The relative age of `iso` at `now`, as a catalog key and its number. */
export function ageOf(
  iso: string,
  now: number,
): { key: MessageKey; vars: { n: number } } {
  const ms = Math.max(0, now - Date.parse(iso));
  if (ms < MINUTE) return { key: "age.now", vars: { n: 0 } };
  if (ms < HOUR) return { key: "age.m", vars: { n: Math.floor(ms / MINUTE) } };
  if (ms < DAY) return { key: "age.h", vars: { n: Math.floor(ms / HOUR) } };
  return { key: "age.d", vars: { n: Math.floor(ms / DAY) } };
}

/** `2026-12-03 07:02 UTC`, the same in every language. */
export function utcMinute(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return `${at.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}
