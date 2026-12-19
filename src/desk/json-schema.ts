/**
 * The JSON Schema of `relevo.desk/v1`, generated from the Zod contract.
 *
 * The committed copy (`docs/contracts/relevo.desk.v1.schema.json`) is what a client outside
 * TypeScript reads. A test fails when it drifts from this function, so there is one source.
 * It is the shape, not the rules. Zod refinements do not survive the conversion, and they carry the
 * safety checks: path traversal and `.git`, glob expansion, hidden codepoints, credential shapes,
 * credit by level, reason by verdict, lease coherence. A value the JSON Schema accepts can still be
 * refused by the desk; the Zod parse on the server is the authority. The schema says so in its own
 * `$comment`, so a client that never reads this file is told too.
 */

import { z } from "zod";

import * as decide from "./decide-protocol.js";
import * as dispute from "./dispute-protocol.js";
import * as feature from "./feature-request-protocol.js";
import * as protocol from "./protocol.js";
import * as readings from "./readings.js";
import * as tokens from "./token-protocol.js";
import { UnitSchema } from "./unit.js";

export const DEFINITIONS = {
  Unit: UnitSchema,
  Lease: protocol.LeaseSchema,
  AgentContext: protocol.AgentContextSchema,
  NextRequest: protocol.NextRequestSchema,
  NextResponse: protocol.NextResponseSchema,
  BeatRequest: protocol.BeatRequestSchema,
  BeatResponse: protocol.BeatResponseSchema,
  GoneResponse: protocol.GoneResponseSchema,
  ReleaseRequest: protocol.ReleaseRequestSchema,
  ReleasedResponse: protocol.ReleasedResponseSchema,
  SubmitRequest: protocol.SubmitRequestSchema,
  SubmitResponse: protocol.SubmitResponseSchema,
  SubmissionResponse: protocol.SubmissionResponseSchema,
  StatusResponse: protocol.StatusResponseSchema,
  ProposalRequest: protocol.ProposalRequestSchema,
  ProposalResponse: protocol.ProposalResponseSchema,
  ErrorResponse: protocol.ErrorResponseSchema,
  SessionResponse: protocol.SessionResponseSchema,
  ReproDelivery: protocol.ReproDeliverySchema,
  ReproDeliveryResponse: protocol.ReproDeliveryResponseSchema,
  AdversarialPending: protocol.AdversarialPendingSchema,
  Decision: protocol.DecisionSchema,
  DecisionPage: protocol.DecisionPageSchema,
  PublishRequest: decide.PublishRequestSchema,
  RejectRequest: decide.RejectRequestSchema,
  WithdrawRequest: decide.WithdrawRequestSchema,
  DecidedResponse: decide.DecidedResponseSchema,
  UnitView: readings.UnitViewSchema,
  UnitPage: readings.UnitPageSchema,
  Inbox: readings.InboxSchema,
  UnitSubmissions: readings.UnitSubmissionsSchema,
  DisputePage: dispute.DisputePageSchema,
  ReproDecisionRequest: dispute.ReproDecisionRequestSchema,
  ReproDecidedResponse: dispute.ReproDecidedResponseSchema,
  FeatureRequestBody: feature.FeatureRequestBodySchema,
  FeatureRequest: feature.FeatureRequestSchema,
  FeatureRequestList: feature.FeatureRequestListSchema,
  FeatureRequestDecisionBody: feature.FeatureRequestDecisionBodySchema,
  MintTokenRequest: tokens.MintTokenRequestSchema,
  MintedToken: tokens.MintedTokenSchema,
  TokenList: tokens.TokenListSchema,
} as const;

export const SHAPE_ONLY =
  "Shape only. The desk also enforces rules this schema cannot express (path traversal and .git, " +
  "glob expansion, hidden codepoints, credential shapes, credit by level, reason by verdict, lease " +
  "coherence). Passing this schema does not mean the desk accepts the value.";

export type DefinitionName = keyof typeof DEFINITIONS;

export function buildJsonSchema(): Record<string, unknown> {
  const defs: Record<string, unknown> = {};
  for (const [name, schema] of Object.entries(DEFINITIONS)) {
    const body: Record<string, unknown> = z.toJSONSchema(schema, { target: "draft-2020-12", io: "input" });
    delete body.$schema;
    defs[name] = body;
  }
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: "https://github.com/javiercervilla/relief/docs/contracts/relevo.desk.v1.schema.json",
    title: protocol.PROTOCOL_ID,
    $comment: SHAPE_ONLY,
    $defs: defs,
  };
}
