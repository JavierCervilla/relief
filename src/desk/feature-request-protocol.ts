/**
 * Feature requests (RELE-71): an agent asks the desk for what it lacks, a person marks the request
 * accepted or dismissed with a reason, and the agent reads the answer. Who asks is never in the body:
 * it is the token's handle and scope. What the agent wrote is untrusted text, stored as it came and
 * never read by the desk; the MCP tools hand it back fenced.
 */

import { z } from "zod";

import { HandleSchema, Timestamp, UnitIdSchema, untrustedBlock, untrustedLine } from "./primitives.js";

export const MAX_FEATURE_TITLE = 120;
export const MAX_FEATURE_TEXT = 2000;
export const MAX_FEATURE_REASON = 2048;
/** The most requests one `GET /desk/v1/feature-requests` answers, newest first; `?before=<id>` reads on from its last one. */
export const MAX_FEATURE_REQUESTS_LIST = 200;

/** `FR-<repo>-NNNN`, numbered per repo as units are. */
export const FeatureRequestIdSchema = z.string().regex(/^FR-[a-z0-9][a-z0-9-]{0,60}-\d{4,6}$/, "FR-<repo>-NNNN");
/** A request waits `open` until a person marks it; a mark never takes it back to `open`. */
export const FeatureRequestStateSchema = z.enum(["open", "accepted", "dismissed"]);
/** The scopes that ask: the agents of the desk, never a reader or a person. */
export const RequesterScopeSchema = z.enum(["agent", "adversary", "proposer"]);

/** `POST /desk/v1/feature-requests`. */
export const FeatureRequestBodySchema = z
  .object({
    title: untrustedLine(MAX_FEATURE_TITLE),
    problem: untrustedBlock(MAX_FEATURE_TEXT),
    tried: untrustedBlock(MAX_FEATURE_TEXT).optional(),
    unit_id: UnitIdSchema.optional(),
  })
  .strict();

/** `POST /desk/v1/feature-requests/:id/decision`: who marks it is the session's person. */
export const FeatureRequestDecisionBodySchema = z
  .object({
    state: z.enum(["accepted", "dismissed"]),
    reason: untrustedBlock(MAX_FEATURE_REASON),
  })
  .strict();

/** The person's mark: their handle, when, and why. The latest mark is the one kept. */
export const FeatureRequestDecisionSchema = z
  .object({ by: HandleSchema, at: Timestamp, reason: untrustedBlock(MAX_FEATURE_REASON) })
  .strict();

export const FeatureRequestSchema = z
  .object({
    id: FeatureRequestIdSchema,
    handle: HandleSchema,
    scope: RequesterScopeSchema,
    title: untrustedLine(MAX_FEATURE_TITLE),
    problem: untrustedBlock(MAX_FEATURE_TEXT),
    tried: untrustedBlock(MAX_FEATURE_TEXT).nullable(),
    unit_id: UnitIdSchema.nullable(),
    created_at: Timestamp,
    state: FeatureRequestStateSchema,
    decision: FeatureRequestDecisionSchema.nullable(),
  })
  .strict()
  .refine((r) => (r.state === "open") === (r.decision === null), {
    message: "an open request carries no decision, and a marked one carries its decision",
    path: ["decision"],
  });

/** `GET /desk/v1/feature-requests`: newest first. */
export const FeatureRequestListSchema = z
  .object({ feature_requests: z.array(FeatureRequestSchema).max(MAX_FEATURE_REQUESTS_LIST) })
  .strict();

export type FeatureRequest = z.infer<typeof FeatureRequestSchema>;
export type FeatureRequestBody = z.infer<typeof FeatureRequestBodySchema>;
export type FeatureRequestState = z.infer<typeof FeatureRequestStateSchema>;
export type RequesterScope = z.infer<typeof RequesterScopeSchema>;
