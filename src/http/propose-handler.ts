/**
 * `POST /desk/v1/units` (RELE-52, design doc RELE-4 §5 steps 1-2): a
 * proposer agent's proposal goes through intake, which runs the red test 3
 * times on the desk's runner, and lands in `proposed`. Only a person
 * publishes it (I1); nothing here fixes its approval hash (I2). Intake has
 * a time budget under the 30 s `propose_unit` waits (RELE-22): past it the
 * answer is 503 and nothing was stored, so a retry never makes a second unit
 * of a proposal the proposer was not told about.
 */

import type { z } from "zod";

import { INTAKE_BUDGET_MS, IntakeTimeout } from "../desk/budget.js";
import { intake, type IntakeResult } from "../desk/intake.js";
import type { Rejection } from "../desk/intake-checks.js";
import {
  ProposalResponseSchema,
  type ProposalRequestSchema,
} from "../desk/protocol.js";
import { failure, json, type JsonReply } from "./reply.js";
import type { HandlerContext } from "./route-types.js";

type Proposal = z.infer<typeof ProposalRequestSchema>;

/** When to try again after intake ran out of its budget. */
const BUDGET_RETRY_S = 60;

/**
 * Intake's typed refusal. A full queue (I11) is back-pressure, the 429 of
 * the desk's other limits, with no wait to give: it frees when a person
 * decides. Every other reason is the proposal against the repo, a 409.
 * `detail` is the desk's own words (I9).
 */
function refused(rejection: Rejection): JsonReply {
  const { reason, detail } = rejection;
  if (reason === "queue_full") {
    return failure("rate_limited", `queue_full: ${detail}`);
  }
  if (reason === "schema") return failure("bad_request", detail);
  return failure("proposal_refused", `${reason}: ${detail}`, { reason });
}

export async function proposeHandler(
  ctx: HandlerContext,
): Promise<JsonReply> {
  if (ctx.intake === null) {
    const closed = "this desk has no runner configured: proposing is closed";
    return failure("unavailable", closed);
  }
  const proposal = ctx.body as Proposal;
  // The proposer is its token, never the body (RELE-10 H1).
  const named = proposal.proposed_by.handle.toLowerCase();
  if (named !== ctx.who.handle) {
    const why = "proposed_by.handle must be the name your token names";
    return failure("bad_request", why);
  }
  const budgetMs = ctx.intake.budgetMs ?? INTAKE_BUDGET_MS;
  // The store's commit is synchronous, out of the signal's reach: it gets the deadline.
  const deadline = Date.now() + budgetMs;
  const budget = AbortSignal.timeout(budgetMs);
  let result: IntakeResult;
  try {
    result = await intake(proposal, { ...ctx.intake, store: ctx.store }, budget, deadline);
  } catch (error) {
    if (!(error instanceof IntakeTimeout)) throw error;
    return failure("unavailable", error.message, { retryAfterS: BUDGET_RETRY_S });
  }
  if (!result.accepted) return refused(result);
  return json(201, result.response, ProposalResponseSchema);
}
