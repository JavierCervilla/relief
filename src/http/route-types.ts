/** The shapes the router and the handlers share. */

import type { z } from "zod";

import type { IntakePorts } from "../desk/intake.js";
import type { JudgeDeps } from "../desk/judge/judge.js";
import type { DeskStore } from "../desk/store/desk-store.js";
import type { SessionAuthority } from "../desk/store/session-store.js";
import type { TokenScope } from "../desk/store/token-store.js";
import type { AgentContext, Caller, DistinctHeaders, TokenAuthority } from "./auth.js";
import type { AccessTokenVerifier } from "./oauth/access-token.js";
import type { Reply } from "./reply.js";

/** The JOIN.md the desk serves, and the sha256 of its bytes. */
export interface Join {
  text: string;
  sha256: string;
}

/** Person login (RELE-38): without it the session routes answer 404 and no cookie is read. */
export interface Login {
  verifier: AccessTokenVerifier;
  sessions: SessionAuthority;
  /** `sub` to handle: who may open a session, and the name they sign with. */
  people: ReadonlyMap<string, string>;
  /** The only `Origin` a cookie-authenticated write (and a login that sends one) may carry. */
  webOrigin: string;
  /** The web's public OAuth client (RELE-41); without it `GET /desk/v1/login` answers 404. */
  client?: LoginClient;
}

/** What the web needs to start a login: the issuer, its public client id there, and the resource. */
export interface LoginClient {
  issuer: string;
  clientId: string;
  resource: string;
}

export interface HandlerContext {
  store: DeskStore;
  /** Set when person login is configured; the session handlers read it. */
  login: Login | null;
  join: Join;
  /** The desk's tokens: a person mints, lists and revokes them on the web (RELE-85). */
  tokens: TokenAuthority;
  /** What the judge reads; null on a desk with no judge configured, where `submit` is closed. */
  judge: JudgeDeps | null;
  /**
   * What intake runs a proposal with (RELE-52); null on a desk with no
   * runner configured, where proposing is closed.
   */
  intake: IntakePorts | null;
  who: Caller;
  /** Set for agent callers on every route but `join`. */
  agent: AgentContext | null;
  headers: DistinctHeaders;
  /** Already checked against the route's body schema. */
  body: unknown;
  /**
   * The `:id` of `/desk/v1/units/:id`, `/desk/v1/submissions/:id`, `/desk/v1/repros/:id`,
   * `/desk/v1/feature-requests/:id` or `/desk/v1/tokens/:id`, unchecked; empty elsewhere.
   */
  param: string;
  /** The query string, unchecked: only the routes that read one look at it. */
  query: URLSearchParams;
}

export interface TokenRoute {
  scopes: readonly TokenScope[];
  /** The request body schema of a POST route; GET routes read no body. */
  body: z.ZodType | null;
  /** Whether an agent caller must send its context headers (every route but `join`). */
  agentHeaders: boolean;
  /** Only a caller authenticated by a session cookie (RELE-38), not by a bearer token. */
  sessionOnly?: true;
  /** `submit` awaits the judge; every other handler answers at once. */
  run(ctx: HandlerContext): Reply | Promise<Reply>;
}

/**
 * `POST /desk/v1/session` (RELE-38): authenticated by a person's OAuth access token, not by a desk
 * token, so it has no `HandlerContext` caller. `person` is the README's name for that.
 */
export interface LoginRoute {
  scopes: readonly ["person"];
  /** `limit` charges the verified `sub` its login budget: null to go ahead, else the seconds to wait. */
  exchange(login: Login, accessToken: string, limit: (sub: string) => number | null): Promise<Reply>;
}

/** `GET /desk/v1/login` (RELE-41): public, no caller at all; it reads only the desk's configuration. */
export interface PublicRoute {
  scopes: readonly ["public"];
  serve(client: LoginClient): Reply;
}

export type Route = TokenRoute | LoginRoute | PublicRoute;
