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

import type { IntakePorts } from "../desk/intake.js";
import type { JudgeDeps } from "../desk/judge/judge.js";
import { startJudgeLoop } from "../desk/judge/tick.js";
import type { DeskStore } from "../desk/store/desk-store.js";
import { agentContext, bearerToken, caller, type Caller, type TokenAuthority } from "./auth.js";
import { readJsonBody } from "./body.js";
import { deskLimiters, LOGIN_KEY, type DeskLimiters } from "./rate-limit.js";
import { failure, send, sendInternalError, type Reply } from "./reply.js";
import type { HandlerContext, Join, Login, LoginRoute, TokenRoute } from "./route-types.js";
import { matchRoute } from "./routes.js";
import { csrfRefusal, loginOriginRefused } from "./session.js";
import { serveWeb, type WebAssets } from "./web.js";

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
  /**
   * Intake's ports (RELE-52): the runner the red test runs on, git and the
   * check runs. Without them `POST /desk/v1/units` answers 503.
   */
  intake?: IntakePorts;
  /** Person login (RELE-38); without it the session routes answer 404 and no cookie is read. */
  login?: Login;
  /** The rate limiters; a test passes its own to read their sizes. */
  limiters?: DeskLimiters;
  /** The built web (RELE-41), served on every path outside `/desk/`; without it those paths are 404. */
  web?: WebAssets;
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
function overBudget(who: Caller, limiters: DeskLimiters, nowMs: number): Reply | null {
  const wait = who.session === null ? limiters.interval.take(who.rateKey, nowMs) : limiters.burst.take(who.rateKey, nowMs);
  if (wait === null) return null;
  const why = who.session === null ? "one request every 2 s" : "30 requests at once, then one a second";
  return failure("rate_limited", why, { retryAfterS: wait });
}

/** Everything before the body: who is calling, whether they may, and their context headers. */
function admit(req: IncomingMessage, route: TokenRoute, target: Target, deps: DeskHttpDeps, limiters: DeskLimiters): Gate {
  const login = deps.login ?? null;
  const who = caller(req.headersDistinct, deps.tokens, login);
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
  const intake = deps.intake ?? null;
  const headers = req.headersDistinct;
  const { param, query } = target;
  const { store, join, tokens } = deps;
  const ctx = { store, login, join, tokens, judge, intake, who, agent, headers, body: undefined, param, query };
  return { ok: true, ctx };
}

/**
 * `POST /desk/v1/session`. Nothing a client sends becomes a limiter key before it is verified: every
 * attempt spends the one shared login budget (`LOGIN_BURST`, see rate-limit.ts), and only a verified
 * token is then counted under its `sub`, one login every 2 s per person. An unverified caller can
 * at most exhaust the shared budget; it cannot grow the desk's memory or spend one person's budget.
 * The client address is not used: behind the TLS proxy every client has the same one.
 */
async function loginGate(req: IncomingMessage, route: LoginRoute, login: Login, deps: DeskHttpDeps, limiters: DeskLimiters) {
  if (loginOriginRefused(req.headersDistinct, login)) return failure("forbidden_origin", "not from the desk's web");
  const token = bearerToken(req.headersDistinct);
  if (token === undefined) return failure("unauthorized", "an OAuth access token is required");
  const now = deps.clock().getTime();
  const wait = limiters.login.take(LOGIN_KEY, now);
  if (wait !== null) return failure("rate_limited", "too many logins on this desk", { retryAfterS: wait });
  return route.exchange(login, token, (sub) => limiters.loginBySub.take(sub, now));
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

/** The `:id` of the route and the query string of the request target. */
interface Target {
  param: string;
  query: URLSearchParams;
}

/** The request target, or null when it does not parse (`//[/x`, `//desk:99999/x`). */
function urlOf(target: string): URL | null {
  try {
    return new URL(target, "http://desk.invalid");
  } catch {
    return null;
  }
}

async function handle(req: IncomingMessage, res: ServerResponse, deps: DeskHttpDeps, limiters: DeskLimiters) {
  const url = urlOf(req.url ?? "/");
  if (url === null) return send(res, failure("bad_request", "malformed request target"));
  if (deps.web !== undefined && !url.pathname.startsWith("/desk/")) {
    const request = { method: req.method ?? "", pathname: url.pathname };
    return serveWeb(res, request, deps.web, deps.login?.client?.issuer ?? null);
  }
  const match = matchRoute(req.method ?? "", url.pathname);
  if (match === null) return send(res, failure("not_found", "no such endpoint"));
  const { route } = match;
  // Without login configured, the session routes do not exist (RELE-38).
  const absent = failure("not_found", "no such endpoint");
  if ("serve" in route) {
    const client = deps.login?.client;
    return send(res, client === undefined ? absent : route.serve(client));
  }
  if ("exchange" in route) {
    return send(res, deps.login === undefined ? absent : await loginGate(req, route, deps.login, deps, limiters));
  }
  if (route.sessionOnly === true && deps.login === undefined) return send(res, absent);
  const gate = admit(req, route, { param: match.param, query: url.searchParams }, deps, limiters);
  if (!gate.ok) return send(res, gate.reply);
  return send(res, await withBody(req, route, gate.ctx));
}

export function createDeskHttpServer(deps: DeskHttpDeps): Server {
  const limiters = deps.limiters ?? deskLimiters();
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
