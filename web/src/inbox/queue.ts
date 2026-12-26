/**
 * The inbox's list: every proposed unit, oldest first (RELE-44). The desk
 * pages newest first, so the web follows `next_cursor` to the last page and
 * sorts: the proposal that has waited longest comes on that one.
 */

import type { Result } from "../api/call.js";
import type { UnitPage, UnitSummary } from "../api/units.js";

export type ReadPage = (cursor: string | null) => Promise<Result<UnitPage>>;

/** Oldest `proposed_at` first; the id breaks a tie, so the order is fixed. */
export function oldestFirst(units: readonly UnitSummary[]): UnitSummary[] {
  return [...units].sort((a, b) => {
    const at = Date.parse(a.proposed_at) - Date.parse(b.proposed_at);
    return at !== 0 ? at : a.id.localeCompare(b.id);
  });
}

/** The whole list, or the first failed page's answer. */
export async function readQueue(
  readPage: ReadPage,
): Promise<Result<UnitSummary[]>> {
  const units: UnitSummary[] = [];
  let cursor: string | null = null;
  const read = new Set<string>();
  do {
    const answer = await readPage(cursor);
    if (!answer.ok) return answer;
    units.push(...answer.data.units);
    cursor = answer.data.next_cursor;
    // A cursor already followed would never end.
    if (cursor !== null && read.has(cursor)) break;
    if (cursor !== null) read.add(cursor);
  } while (cursor !== null);
  return { ok: true, status: 200, data: oldestFirst(units) };
}

/** What opens after `id` leaves the list: the next, else the one before. */
export function nextAfter(
  units: readonly { id: string }[],
  id: string,
): string | null {
  const at = units.findIndex((u) => u.id === id);
  const rest = units.filter((u) => u.id !== id);
  if (rest.length === 0) return null;
  const index = at < 0 ? 0 : Math.min(at, rest.length - 1);
  return rest[index]?.id ?? null;
}

/** Where an arrow, J, K, Home or End moves in `units`; or null. */
export function step(
  units: readonly { id: string }[],
  open: string | null,
  key: string,
): string | null {
  const at = units.findIndex((u) => u.id === open);
  const last = units.length - 1;
  const [next, before] = [at + 1, at - 1];
  const to = { ArrowDown: next, j: next, ArrowUp: before, k: before,
    Home: 0, End: last }[key];
  if (to === undefined) return null;
  return units[Math.min(last, Math.max(0, to))]?.id ?? null;
}
