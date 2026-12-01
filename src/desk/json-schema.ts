/**
 * The JSON Schema of `relevo.desk/v1`, generated from the Zod contract.
 *
 * The committed copy (`docs/contracts/relevo.desk.v1.schema.json`) is what a client outside
 * TypeScript reads. A test fails when it drifts from this function, so there is one source.
 * Refinements (credit by level, reason by verdict) do not survive the conversion: the Zod parse
 * is the authority, the JSON Schema is the shape.
 */

import { z } from "zod";

import * as protocol from "./protocol.js";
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
  SubmitRequest: protocol.SubmitRequestSchema,
  SubmitResponse: protocol.SubmitResponseSchema,
  SubmissionResponse: protocol.SubmissionResponseSchema,
  StatusResponse: protocol.StatusResponseSchema,
  ProposalRequest: protocol.ProposalRequestSchema,
  ProposalResponse: protocol.ProposalResponseSchema,
  ErrorResponse: protocol.ErrorResponseSchema,
} as const;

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
    $defs: defs,
  };
}
