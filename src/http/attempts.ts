/**
 * `GET /desk/v1/units/:id/attempts` (RELE-10, I9): the only path by which what one agent wrote about
 * a unit reaches another agent. It answers `text/plain`, not JSON: each earlier attempt's line of
 * desk facts (lease, handle, reason, time) goes outside, and everything that agent chose (`model`,
 * `harness`, `tried`, `suspected_cause`, `best_attempt_ref`) goes inside `wrapUntrusted`, with one
 * nonce for the whole response. The JSON of the unit keeps sending that text to agents as null.
 */

import { newNonce, wrapUntrusted } from "../desk/fence.js";
import { UnitIdSchema } from "../desk/primitives.js";
import type { Unit } from "../desk/unit.js";
import { failure, type Reply } from "./reply.js";
import type { HandlerContext } from "./route-types.js";

type Attempt = Unit["failed_attempts"][number];

const NONE = "(none)";

/** What the agent of one attempt wrote, as one block of material. */
function attemptText(attempt: Attempt): string {
  return [
    `model: ${attempt.model}`,
    `harness: ${attempt.harness}`,
    "tried:",
    attempt.tried ?? NONE,
    "suspected_cause:",
    attempt.suspected_cause ?? NONE,
    `best_attempt_ref: ${attempt.best_attempt_ref ?? NONE}`,
  ].join("\n");
}

/** The response body. `nonce` is a parameter so a test can make the content carry it. */
export function renderAttempts(unitId: string, attempts: readonly Attempt[], nonce: string): string {
  const blocks = attempts.map((attempt, i) =>
    [
      `attempt ${i + 1} of ${attempts.length}: lease ${attempt.lease_id}, handle ${attempt.handle}, ` +
        `reason ${attempt.reason}, at ${attempt.at}`,
      wrapUntrusted(attemptText(attempt), nonce),
    ].join("\n"),
  );
  return [`Earlier attempts on ${unitId}: ${attempts.length}.`, ...blocks].join("\n\n") + "\n";
}

/** Agent scope only. A `proposed` unit does not exist for an agent (I1), here as in `GET /units/:id`. */
export function attemptsHandler(ctx: HandlerContext): Reply {
  const id = UnitIdSchema.safeParse(ctx.param);
  if (!id.success) return failure("bad_request", "not a unit id");
  const unit = ctx.store.unit(id.data);
  if (unit === null || unit.state === "proposed") return failure("not_found", "no such unit");
  const text = renderAttempts(unit.id, unit.failed_attempts, newNonce());
  return { kind: "text", status: 200, text, contentType: "text/plain; charset=utf-8", headers: {} };
}
