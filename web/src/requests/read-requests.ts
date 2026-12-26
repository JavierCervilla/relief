/** «Requests»' two reads of the desk, as one list (RELE-71). */

import type { Fetch, Result } from "../api/call.js";
import {
  getNewestRequests,
  getOpenRequests,
  type FeatureRequest,
} from "../api/feature-requests.js";
import { withOpen } from "./filter.js";

/**
 * The open requests first and the newest after them, so a request marked
 * between the two reads is taken from the later one, with its mark.
 */
export async function readRequests(
  fetchFn: Fetch,
): Promise<Result<FeatureRequest[]>> {
  const open = await getOpenRequests(fetchFn);
  if (!open.ok) return open;
  const newest = await getNewestRequests(fetchFn);
  if (!newest.ok) return newest;
  const data = withOpen(newest.data.feature_requests, open.data);
  return { ok: true, status: 200, data };
}
