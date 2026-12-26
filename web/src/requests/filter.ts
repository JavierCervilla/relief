/**
 * «Requests» (RELE-71): the desk's list, newest first, split by state. The
 * web reads it once and filters here, so the three counts agree.
 */

import type {
  FeatureRequest,
  FeatureRequestState,
} from "../api/feature-requests.js";
import { nextAfter } from "../inbox/queue.js";

export const STATES: readonly FeatureRequestState[] =
  ["open", "accepted", "dismissed"];

export type Counts = Record<FeatureRequestState, number>;

export function countsOf(list: readonly FeatureRequest[]): Counts {
  const counts: Counts = { open: 0, accepted: 0, dismissed: 0 };
  for (const r of list) counts[r.state] += 1;
  return counts;
}

export function inState(
  list: readonly FeatureRequest[],
  state: FeatureRequestState,
): FeatureRequest[] {
  return list.filter((r) => r.state === state);
}

/**
 * What opens after a mark: the next open one when it was open, so a person
 * goes on deciding; the same one when they changed a mark.
 */
export function afterMark(
  shown: readonly FeatureRequest[],
  marked: FeatureRequest,
  filter: FeatureRequestState,
): string | null {
  return filter === "open" ? nextAfter(shown, marked.id) : marked.id;
}

/** The list with `marked` as the desk now holds it. */
export function withMark(
  list: readonly FeatureRequest[],
  marked: FeatureRequest,
): FeatureRequest[] {
  return list.map((r) => (r.id === marked.id ? marked : r));
}

/**
 * The screen's list: the newest requests, and the open ones older than those
 * (the first read stops at 200, RELE-71 A10). A request can be marked between
 * the two reads: each is listed once, and since a mark never goes back to
 * open, a marked copy wins.
 */
export function withOpen(
  newest: readonly FeatureRequest[],
  open: readonly FeatureRequest[],
): FeatureRequest[] {
  const read = new Set(newest.map((r) => r.id));
  return [...newest, ...open.filter((r) => !read.has(r.id))];
}
