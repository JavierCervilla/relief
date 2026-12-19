/**
 * «Requests» (RELE-71): the desk's list, newest first, split by state. The
 * web reads it once and filters here, so the three counts agree.
 */

import type {
  FeatureRequest,
  FeatureRequestState,
} from "../api/feature-requests.js";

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

/** The request the panel shows: the chosen one if listed, else the first. */
export function openOf(
  shown: readonly FeatureRequest[],
  chosen: string | null,
): string | null {
  const found = shown.find((r) => r.id === chosen);
  return (found ?? shown[0])?.id ?? null;
}

/** The list with `marked` as the desk now holds it. */
export function withMark(
  list: readonly FeatureRequest[],
  marked: FeatureRequest,
): FeatureRequest[] {
  return list.map((r) => (r.id === marked.id ? marked : r));
}

/**
 * The screen's list: every open request from the `?state=open` read, and the
 * marked ones from the newest-first read. The unfiltered read stops at 200, so
 * an older open request is only in the first (RELE-71 A10).
 */
export function withOpen(
  all: readonly FeatureRequest[],
  open: readonly FeatureRequest[],
): FeatureRequest[] {
  return [...open, ...all.filter((r) => r.state !== "open")];
}
