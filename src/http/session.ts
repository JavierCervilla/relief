/**
 * Person sessions over HTTP (RELE-38): the login that trades an OAuth access token for the session
 * cookie, reading and ending the session, and the CSRF rule for every write a cookie authenticates.
 *
 * The cookie is `HttpOnly`, so a script that slipped into the web cannot read it; the price is that
 * the browser sends it on its own. A cookie-authenticated write therefore needs the web's exact
 * `Origin` and an `X-Relevo-Intent` header, which a cross-site form cannot set.
 */

import { LoginClientResponseSchema, SessionResponseSchema } from "../desk/protocol.js";
import { SESSION_TTL_MS } from "../desk/store/session-store.js";
import { SESSION_COOKIE, single, type Caller, type DistinctHeaders } from "./auth.js";
import { failure, json, type JsonReply, type Reply } from "./reply.js";
import type { HandlerContext, Login, LoginClient } from "./route-types.js";

const COOKIE_ATTRIBUTES = "Path=/; Secure; HttpOnly; SameSite=Strict";

function sessionBody(handle: string, expiresAt: number) {
  return { handle, expires_at: new Date(expiresAt).toISOString() };
}

/**
 * `POST /desk/v1/session`: a verified person on the people list gets a session. One who is not gets
 * `403 not_on_desk` with their `sub`, the only thing the operator needs to add them. A verified
 * `sub` is held to one login every 2 s, on the list or not. The refusal of
 * a token never says which check failed: that would tell a forger how far they got.
 */
export async function exchange(login: Login, accessToken: string, limit: (sub: string) => number | null): Promise<Reply> {
  const verified = await login.verifier.verify(accessToken);
  if (!verified.ok) return failure("unauthorized", "the access token is not valid for this desk");
  const wait = limit(verified.sub);
  if (wait !== null) return failure("rate_limited", "one login every 2 s per person", { retryAfterS: wait });
  const handle = login.people.get(verified.sub);
  if (handle === undefined) {
    return failure("not_on_desk", "you are not on this desk: give your sub to whoever runs it", { sub: verified.sub });
  }
  // Refused like a bad token when the operator revoked this person after the token was issued.
  const opened = login.sessions.open(verified.sub, handle, verified.issuedAt);
  if (opened === null) return failure("unauthorized", "the access token is not valid for this desk");
  const reply = json(201, sessionBody(handle, opened.expiresAt), SessionResponseSchema);
  reply.headers = { "Set-Cookie": `${SESSION_COOKIE}=${opened.token}; ${COOKIE_ATTRIBUTES}; Max-Age=${SESSION_TTL_MS / 1000}` };
  return reply;
}

/** `GET /desk/v1/session`: whose session the cookie is, and when it ends. */
export function sessionHandler(ctx: HandlerContext): Reply {
  const session = ctx.who.session;
  if (session === null) return failure("unauthorized", "a session cookie is required");
  return json(200, sessionBody(session.handle, session.expiresAt), SessionResponseSchema);
}

/** `DELETE /desk/v1/session`: the session is revoked in the store, and the browser told to drop it. */
export function endSessionHandler(ctx: HandlerContext): Reply {
  const session = ctx.who.session;
  if (session === null || ctx.login === null) return failure("unauthorized", "a session cookie is required");
  ctx.login.sessions.revoke(session.tokenHash);
  return { kind: "empty", status: 204, headers: { "Set-Cookie": `${SESSION_COOKIE}=; ${COOKIE_ATTRIBUTES}; Max-Age=0` } };
}

/**
 * The CSRF refusal of a cookie-authenticated request, or null. A bearer caller is not checked: a
 * browser never attaches a bearer token on its own.
 */
export function csrfRefusal(method: string, headers: DistinctHeaders, who: Caller, login: Login): JsonReply | null {
  if (who.session === null || method === "GET") return null;
  const intent = single(headers, "x-relevo-intent");
  if (single(headers, "origin") === login.webOrigin && intent !== undefined && intent.trim() !== "") return null;
  return failure("forbidden_origin", "a write from a session needs the web's Origin and X-Relevo-Intent");
}

/**
 * The login is authenticated by its access token, so a cross-site page could only replay a token it
 * already stole; still, an `Origin` that is sent must be the web's (a repeated one never is).
 */
export function loginOriginRefused(headers: DistinctHeaders, login: Login): boolean {
  return headers.origin !== undefined && single(headers, "origin") !== login.webOrigin;
}

/** `GET /desk/v1/login` (RELE-41): where the web sends a person to sign in. Nothing secret is in it. */
export function loginClientHandler(client: LoginClient): Reply {
  const body = { issuer: client.issuer, client_id: client.clientId, resource: client.resource };
  return json(200, body, LoginClientResponseSchema);
}
