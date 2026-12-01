/** The shapes the router and the handlers share. */

import type { IncomingHttpHeaders } from "node:http";

import type { z } from "zod";

import type { DeskStore } from "../desk/store/desk-store.js";
import type { TokenScope } from "../desk/store/token-store.js";
import type { AgentContext, Caller } from "./auth.js";
import type { Reply } from "./reply.js";

/** The JOIN.md the desk serves, and the sha256 of its bytes. */
export interface Join {
  text: string;
  sha256: string;
}

export interface HandlerContext {
  store: DeskStore;
  join: Join;
  who: Caller;
  /** Set for agent callers on every route but `join`. */
  agent: AgentContext | null;
  headers: IncomingHttpHeaders;
  /** Already checked against the route's body schema. */
  body: unknown;
  /** The `:id` of `/desk/v1/units/:id`, unchecked; empty elsewhere. */
  param: string;
}

export interface Route {
  scopes: readonly TokenScope[];
  /** The request body schema of a POST route; GET routes read no body. */
  body: z.ZodType | null;
  /** Whether an agent caller must send its context headers (every route but `join`). */
  agentHeaders: boolean;
  run(ctx: HandlerContext): Reply;
}
