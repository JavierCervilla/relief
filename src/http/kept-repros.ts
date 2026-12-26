/**
 * `GET /desk/v1/units/:id/repros` (RELE-30): the repros the unit keeps, which J6 runs again on every
 * later submission of it. An agent that takes the unit reads here what its head will be run against.
 * As with the attempts (`attempts.ts`), the answer is `text/plain`: the desk's own facts (the branch to
 * fetch, the blob the judge runs) go outside, and what the adversary chose (path, test id, class and
 * claim) goes inside `wrapUntrusted`, with one nonce for the whole response.
 */

import { newNonce, wrapUntrusted } from "../desk/fence.js";
import { UnitIdSchema } from "../desk/primitives.js";
import { reproBranch, type UnitRepro } from "../desk/store/desk-store.js";
import { failure, type Reply } from "./reply.js";
import type { HandlerContext } from "./route-types.js";

function reproText(repro: UnitRepro): string {
  return [`path: ${repro.path}`, `test_id: ${repro.test_id}`, `class: ${repro.class}`, `claim: ${repro.claim}`].join("\n");
}

function renderKept(unitId: string, kept: readonly UnitRepro[]): string {
  const nonce = newNonce();
  const blocks = kept.map((repro, i) =>
    [
      `repro ${i + 1} of ${kept.length}: branch ${reproBranch(repro.submission_id)}, blob ${repro.blob_id}`,
      wrapUntrusted(reproText(repro), nonce),
    ].join("\n"),
  );
  return [`Repros kept on ${unitId}: ${kept.length}.`, ...blocks].join("\n\n") + "\n";
}

/** Agent scope only. A `proposed` unit does not exist for an agent (I1), here as in `GET /units/:id`. */
export function keptReprosHandler(ctx: HandlerContext): Reply {
  const id = UnitIdSchema.safeParse(ctx.param);
  if (!id.success) return failure("bad_request", "not a unit id");
  const unit = ctx.store.unit(id.data);
  if (unit === null || unit.state === "proposed") return failure("not_found", "no such unit");
  if (ctx.store.keptRepros === undefined) return failure("unavailable", "this desk cannot read a unit's kept repros");
  const text = renderKept(unit.id, ctx.store.keptRepros(unit.id));
  return { kind: "text", status: 200, text, contentType: "text/plain; charset=utf-8", headers: {} };
}
