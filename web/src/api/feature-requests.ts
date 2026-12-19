/**
 * The desk's feature request routes «Requests» calls (RELE-71): the list,
 * every state or one, and a person's mark. Typed by the desk's own
 * schemas, as in `client.ts`.
 */

import type { z } from "zod";

import {
  FeatureRequestListSchema,
  FeatureRequestSchema,
  type FeatureRequest,
  type FeatureRequestDecisionBodySchema,
  type FeatureRequestState,
} from "../../../src/desk/feature-request-protocol.js";
import { call, type Fetch, type Result } from "./call.js";

export type { FeatureRequest, FeatureRequestState };
export type FeatureRequestList = z.infer<typeof FeatureRequestListSchema>;
export type MarkBody = z.infer<typeof FeatureRequestDecisionBodySchema>;
export type Mark = MarkBody["state"];

const REQUESTS = "/desk/v1/feature-requests";

/** Newest first; `state` null reads every request. */
export function getFeatureRequests(
  fetchFn: Fetch,
  state: FeatureRequestState | null,
): Promise<Result<FeatureRequestList>> {
  const path = state === null ? REQUESTS : `${REQUESTS}?state=${state}`;
  const req = { method: "GET", path } as const;
  return call(fetchFn, req, FeatureRequestListSchema);
}

/** A person's mark on `id`, over the last one; the desk answers the request. */
export function markFeatureRequest(
  fetchFn: Fetch,
  id: string,
  body: MarkBody,
): Promise<Result<FeatureRequest>> {
  const path = `${REQUESTS}/${encodeURIComponent(id)}/decision`;
  const req = { method: "POST", path, body } as const;
  return call(fetchFn, req, FeatureRequestSchema);
}
