/**
 * The desk's feature request routes «Requests» calls (RELE-71): the newest,
 * every open one, and a person's mark. Typed by the desk's own
 * schemas, as in `client.ts`.
 */

import type { z } from "zod";

import {
  FeatureRequestListSchema,
  FeatureRequestSchema,
  MAX_FEATURE_REQUESTS_LIST,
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

/** The newest requests, whatever their state: 200 at most. */
export function getNewestRequests(
  fetchFn: Fetch,
): Promise<Result<FeatureRequestList>> {
  const req = { method: "GET", path: REQUESTS } as const;
  return call(fetchFn, req, FeatureRequestListSchema);
}

/**
 * Every open request, newest first: the desk answers 200 at most, so a full
 * answer is read on from its last request. The first failed answer ends it.
 */
export async function getOpenRequests(
  fetchFn: Fetch,
): Promise<Result<FeatureRequest[]>> {
  const open: FeatureRequest[] = [];
  let path = `${REQUESTS}?state=open`;
  for (;;) {
    const req = { method: "GET", path } as const;
    const answer = await call(fetchFn, req, FeatureRequestListSchema);
    if (!answer.ok) return answer;
    const page = answer.data.feature_requests;
    open.push(...page);
    const last = page.at(-1);
    if (last === undefined || page.length < MAX_FEATURE_REQUESTS_LIST) break;
    path = `${REQUESTS}?state=open&before=${last.id}`;
  }
  return { ok: true, status: 200, data: open };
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
