/**
 * The desk's unit routes the inbox calls (RELE-44): the proposed list, one
 * unit with the hash a person would sign today, and the two decisions.
 * Typed by the desk's own schemas, as in `client.ts`.
 */

import type { z } from "zod";

import {
  DecidedResponseSchema,
  PublishRequestSchema,
  RejectRequestSchema,
} from "../../../src/desk/decide-protocol.js";
import {
  UnitPageSchema,
  UnitViewSchema,
} from "../../../src/desk/readings.js";
import { call, type Fetch, type Result } from "./call.js";

export type UnitPage = z.infer<typeof UnitPageSchema>;
export type UnitSummary = UnitPage["units"][number];
export type UnitView = z.infer<typeof UnitViewSchema>;
export type Decided = z.infer<typeof DecidedResponseSchema>;
export type PublishBody = z.infer<typeof PublishRequestSchema>;
export type RejectBody = z.infer<typeof RejectRequestSchema>;

const UNITS = "/desk/v1/units";

/** One page of the units waiting for a person; `cursor` from the last. */
export function getProposedPage(
  fetchFn: Fetch,
  cursor: string | null,
): Promise<Result<UnitPage>> {
  const query = new URLSearchParams({ state: "proposed" });
  if (cursor !== null) query.set("cursor", cursor);
  const req = { method: "GET", path: `${UNITS}?${query}` } as const;
  return call(fetchFn, req, UnitPageSchema);
}

export function getUnit(fetchFn: Fetch, id: string): Promise<Result<UnitView>> {
  const path = `${UNITS}/${encodeURIComponent(id)}`;
  const req = { method: "GET", path } as const;
  return call(fetchFn, req, UnitViewSchema);
}

/** Publish or reject `id`; the body carries the hash the person read. */
export function decide(
  fetchFn: Fetch,
  id: string,
  body: { kind: "publish" } & PublishBody | { kind: "reject" } & RejectBody,
): Promise<Result<Decided>> {
  const { kind, ...rest } = body;
  const path = `${UNITS}/${encodeURIComponent(id)}/${kind}`;
  const req = { method: "POST", path, body: rest } as const;
  return call(fetchFn, req, DecidedResponseSchema);
}
