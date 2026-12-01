/** The shapes the router and the handlers share. */

import type { z } from "zod";

import type { JudgeDeps } from "../desk/judge/judge.js";
import type { DeskStore } from "../desk/store/desk-store.js";
import type { TokenScope } from "../desk/store/token-store.js";
import type { AgentContext, Caller, DistinctHeaders } from "./auth.js";
import type { Reply } from "./reply.js";

/** The JOIN.md the desk serves, and the sha256 of its bytes. */
export interface Join {
  text: string;
  sha256: string;
}

export interface HandlerContext {
  store: DeskStore;
  join: Join;
  /** What the judge reads; null on a desk with no judge configured, where `submit` is closed. */
  judge: JudgeDeps | null;
  who: Caller;
  /** Set for agent callers on every route but `join`. */
  agent: AgentContext | null;
  headers: DistinctHeaders;
  /** Already checked against the route's body schema. */
  body: unknown;
  /** The `:id` of `/desk/v1/units/:id` or `/desk/v1/submissions/:id`, unchecked; empty elsewhere. */
  param: string;
}

export interface Route {
  scopes: readonly TokenScope[];
  /** The request body schema of a POST route; GET routes read no body. */
  body: z.ZodType | null;
  /** Whether an agent caller must send its context headers (every route but `join`). */
  agentHeaders: boolean;
  /** `submit` awaits the judge; every other handler answers at once. */
  run(ctx: HandlerContext): Reply | Promise<Reply>;
}
