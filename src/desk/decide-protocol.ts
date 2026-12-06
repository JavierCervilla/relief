/**
 * The bodies of a person's three decisions on a unit (RELE-40): `POST /desk/v1/units/:id/publish`,
 * `/reject` and `/withdraw`, and what each answers. Who decides is never in the body: it is the
 * session's person.
 */

import { z } from "zod";

import { Sha256Hex, UnitIdSchema, untrustedBlock } from "./primitives.js";
import {
  DecisionIdSchema,
  MAX_DECISION_NOTE,
  RejectReasonSchema,
  WithdrawReasonSchema,
} from "./protocol.js";
import { UnitStateSchema } from "./unit.js";

const note = untrustedBlock(MAX_DECISION_NOTE).optional();

/** Publish the version of the unit the person read: its `approval_hash`. */
export const PublishRequestSchema = z.object({ approved_hash: Sha256Hex, note }).strict();
/** Reject a proposal, also against the version read, with one of the closed codes. */
export const RejectRequestSchema = z
  .object({ approved_hash: Sha256Hex, reason: RejectReasonSchema, note })
  .strict();
/** Withdraw a unit in circulation, with one of the closed codes. */
export const WithdrawRequestSchema = z.object({ reason: WithdrawReasonSchema, note }).strict();

/** A decision written: the unit's new state and the `D-` of the decision. */
export const DecidedResponseSchema = z
  .object({ unit_id: UnitIdSchema, state: UnitStateSchema, decision_id: DecisionIdSchema })
  .strict();
