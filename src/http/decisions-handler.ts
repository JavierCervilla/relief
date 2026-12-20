/**
 * `GET /desk/v1/decisions` (RELE-17): the desk's decision record, newest first, 50 a page. Readers
 * and people read it. The query string is checked whole: an unknown or repeated parameter, a kind
 * outside the contract, a unit id of another shape or a cursor the desk did not give is a 400, never
 * a filter silently dropped.
 */

import { z } from "zod";

import { UnitIdSchema } from "../desk/primitives.js";
import { DecisionKindSchema, DecisionPageSchema } from "../desk/protocol.js";
import { decodeCursor } from "../desk/store/decision-ops.js";
import { failure, json, type JsonReply } from "./reply.js";
import type { HandlerContext } from "./route-types.js";

const QuerySchema = z
  .object({ kind: DecisionKindSchema.optional(), unit: UnitIdSchema.optional(), cursor: z.string().optional() })
  .strict();

export function decisionsHandler(ctx: HandlerContext): JsonReply {
  const keys = [...ctx.query.keys()];
  if (new Set(keys).size !== keys.length) return failure("bad_request", "a query parameter is repeated");
  const query = QuerySchema.safeParse(Object.fromEntries(ctx.query));
  if (!query.success) return failure("bad_request", "the query does not match: kind, unit and cursor only");
  const { kind, unit, cursor } = query.data;
  const after = cursor === undefined ? undefined : decodeCursor(cursor);
  if (after === null) return failure("bad_request", "not a cursor this desk gave");
  // A well-formed cursor still names a decision of this desk's, or this desk never gave it.
  const known = after === undefined || ctx.store.decisionCursorKnown?.(after) === true;
  if (!known) return failure("bad_request", "not a cursor this desk gave");
  return json(200, ctx.store.decisions({ kind, unit, cursor: after }), DecisionPageSchema);
}
