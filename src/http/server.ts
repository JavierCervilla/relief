/**
 * The desk's HTTP server (RELE-9, design doc RELE-4 §3), on `node:http` alone. One request goes
 * through, in order: route, bearer token or session cookie (401), rate limit (429), scope (403), the
 * CSRF rule of a cookie-authenticated write (403 `forbidden_origin`), agent context headers (400,
 * 409 `join_outdated`), body cap and schema (400), the handler, and the response's own schema (500
 * if it does not match). A store that cannot take the write lock answers 503 + `Retry-After`.
 * A request target `URL` cannot read is a 400, before anything else. `POST /desk/v1/session` takes
 * its own way (`loginGate`): it is authenticated by an OAuth access token, not by a desk token.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import type { JudgeDeps } from "../desk/judge/judge.js";
import { startJudgeLoop } from "../desk/judge/tick.js";
import type { DeskStore } from "../desk/store/desk-store.js";
import { hashToken } from "../desk/store/token-store.js";
import { agentContext, bearerToken, caller, type Caller, type TokenAuthority } from "./auth.js";
import { readJsonBody } from "./body.js";
import { BurstLimiter, RateLimiter } from "./rate-limit.js";
import { failure, send, sendInternalError, type Reply } from "./reply.js";
import type { HandlerContext, Join, Login, LoginRoute, TokenRoute } from "./route-types.js";
import { matchRoute } from "./routes.js";
import { csrfRefusal, loginOriginRefused } from "./session.js";

export interface DeskHttpDeps {
  store: DeskStore;
  tokens: TokenAuthority;
  join: Join;
  /** The rate limiter's clock; the store keeps its own. */
  clock: () => Date;
  /**
   * The judge's ports; without them `submit` answers 503 and stores nothing. With them the server
   * also runs the judge's poller (J4-J5) until it closes, on `clock`.
   */
  judge?: JudgeDeps;
  /** Person login (RELE-38); without it the session routes answer 404 and no cookie is read. */
  login?: Login;
}

interface Limiters {
  /** One request every 2 s: every caller but a session, and logins. */
  interval: RateLimiter;
  /** A burst, then one a second: callers authenticated by a session cookie. */
  burst: BurstLimiter;
}

/** A slow client cannot hold a connection open: whole request, and headers, within these. */
export const REQUEST_TIMEOUT_MS = 30_000;
export const HEADERS_TIMEOUT_MS = 10_000;

/** Seconds a caller waits when the store is busy. */
const BUSY_RETRY_S = 2;
/** SQLITE_BUSY and SQLITE_LOCKED: another connection holds the write lock past the busy timeout. */
const BUSY_CODES = new Set([5, 6]);

function isBusy(error: unknown): boolean {
  return typeof error === "object" && error !== null && BUSY_CODES.has((error as { errcode?: number }).errcode ?? 0);
}

type Gate = { ok: true; ctx: HandlerContext } | { ok: false; reply: Reply };

/** The caller's budget: a session's bucket, or the 2 s interval. Null when it may go ahead. */
function overBudget(who: Caller, limiters: Limiters, nowMs: number): Reply | null {
  const wait = who.session === null ? limiters.interval.take(who.rateKey, nowMs) : limiters.burst.take(who.rateKey, nowMs);
  if (wait === null) return null;
  const why = who.session === null ? "one request every 2 s" : "30 requests at once, then one a second";
  return failure("rate_limited", why, { retryAfterS: wait });
}

/** Everything before the body: who is calling, whether they may, and their context headers. */
function admit(req: IncomingMessage, route: TokenRoute, param: string, deps: DeskHttpDeps, limiters: Limiters): Gate {
  const login = deps.login ?? null;
  const who = caller(req.headersDistinct, deps.tokens, login?.sessions ?? null);
  if (who === null) return { ok: false, reply: failure("unauthorized", "a valid bearer token is required") };
  const spent = overBudget(who, limiters, deps.clock().getTime());
  if (spent !== null) return { ok: false, reply: spent };
  if (route.sessionOnly === true && who.session === null) {
    return { ok: false, reply: failure("unauthorized", "a session cookie is required") };
  }
  if (!route.scopes.includes(who.scope)) return { ok: false, reply: failure("forbidden_scope", "not for this token") };
  const csrf = login === null ? null : csrfRefusal(req.method ?? "", req.headersDistinct, who, login);
  if (csrf !== null) return { ok: false, reply: csrf };
  let agent = null;
  if (who.scope === "agent" && route.agentHeaders) {
    const context = agentContext(req.headersDistinct, deps.join.sha256);
    if ("kind" in context) return { ok: false, reply: context };
    agent = context;
  }
  const judge = deps.judge ?? null;
  const headers = req.headersDistinct;
  const ctx = { store: deps.store, login, join: deps.join, judge, who, agent, headers, body: undefined, param };
  return { ok: true, ctx };
}

/**
 * `POST /desk/v1/session`. The login is counted under the hash of the access token it presents: a
 * person retrying the same token waits, and nobody can spend another person's budget without
 * holding their token. Counting under the client address would put everyone behind the TLS proxy
 * in one budget, which one attacker could then spend for all. A forger with fresh garbage tokens
 * gets no budget cap, but each one dies at parsing or at the signature, and the JWKS behind them is
 * fetched at most once a minute.
 */
async function loginGate(req: IncomingMessage, route: LoginRoute, login: Login, deps: DeskHttpDeps, limiter: RateLimiter) {
  if (loginOriginRefused(req.headersDistinct, login)) return failure("forbidden_origin", "not from the desk's web");
  const token = bearerToken(req.headersDistinct);
  if (token === undefined) return failure("unauthorized", "an OAuth access token is required");
  const wait = limiter.take(`session-login:${hashToken(token)}`, deps.clock().getTime());
  if (wait !== null) return failure("rate_limited", "one login every 2 s", { retryAfterS: wait });
  return route.exchange(login, token);
}

async function withBody(req: IncomingMessage, route: TokenRoute, ctx: HandlerContext): Promise<Reply> {
  if (route.body === null) return route.run(ctx);
  const raw = await readJsonBody(req);
  // Node closes the connection itself when the body is left unread.
  if (!raw.ok && raw.why === "too_large") return failure("bad_request", "the body is over 64 KiB");
  if (!raw.ok) return failure("bad_request", "the body is not JSON");
  const body = route.body.safeParse(raw.value);
  if (!body.success) return failure("bad_request", "the body does not match the contract");
  return route.run({ ...ctx, body: body.data });
}

/** The path of the request target, or null when it does not parse (`//[/x`, `//desk:99999/x`). */
function pathOf(target: string): string | null {
  try {
    return new URL(target, "http://desk.invalid").pathname;
  } catch {
    return null;
  }
}

async function handle(req: IncomingMessage, res: ServerResponse, deps: DeskHttpDeps, limiters: Limiters) {
  const pathname = pathOf(req.url ?? "/");
  if (pathname === null) return send(res, failure("bad_request", "malformed request target"));
  const match = matchRoute(req.method ?? "", pathname);
  if (match === null) return send(res, failure("not_found", "no such endpoint"));
  const { route } = match;
  // Without login configured, the session routes do not exist (RELE-38).
  const absent = failure("not_found", "no such endpoint");
  if ("exchange" in route) {
    return send(res, deps.login === undefined ? absent : await loginGate(req, route, deps.login, deps, limiters.interval));
  }
  if (route.sessionOnly === true && deps.login === undefined) return send(res, absent);
  const gate = admit(req, route, match.param, deps, limiters);
  if (!gate.ok) return send(res, gate.reply);
  return send(res, await withBody(req, route, gate.ctx));
}

export function createDeskHttpServer(deps: DeskHttpDeps): Server {
  const limiters = { interval: new RateLimiter(), burst: new BurstLimiter() };
  const options = { requestTimeout: REQUEST_TIMEOUT_MS, headersTimeout: HEADERS_TIMEOUT_MS };
  const server = createServer(options, (req, res) => {
    handle(req, res, deps, limiters).catch((error: unknown) => {
      if (res.headersSent) return void res.destroy();
      if (isBusy(error)) return send(res, failure("unavailable", "the desk is busy", { retryAfterS: BUSY_RETRY_S }));
      return sendInternalError(res);
    });
  });
  if (deps.judge !== undefined) server.on("close", startJudgeLoop(deps.store, deps.judge, deps.clock));
  return server;
}
