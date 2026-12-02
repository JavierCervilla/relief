/**
 * The desk's HTTP server (RELE-9, design doc RELE-4 §3), on `node:http` alone. One request goes
 * through, in order: route, bearer token (401), rate limit (429), scope (403), agent context headers
 * (400, 409 `join_outdated`), body cap and schema (400), the handler, and the response's own schema
 * (500 if it does not match). A store that cannot take the write lock answers 503 + `Retry-After`.
 * A request target `URL` cannot read is a 400, before anything else.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import type { JudgeDeps } from "../desk/judge/judge.js";
import { startJudgeLoop } from "../desk/judge/tick.js";
import type { DeskStore } from "../desk/store/desk-store.js";
import { agentContext, caller, type TokenAuthority } from "./auth.js";
import { readJsonBody } from "./body.js";
import { RateLimiter } from "./rate-limit.js";
import { failure, send, sendInternalError, type Reply } from "./reply.js";
import type { HandlerContext, Join, Route } from "./route-types.js";
import { matchRoute } from "./routes.js";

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

/** Everything before the body: who is calling, whether they may, and their context headers. */
function admit(req: IncomingMessage, route: Route, param: string, deps: DeskHttpDeps, limiter: RateLimiter): Gate {
  const who = caller(req.headersDistinct, deps.tokens);
  if (who === null) return { ok: false, reply: failure("unauthorized", "a valid bearer token is required") };
  const wait = limiter.take(who.rateKey, deps.clock().getTime());
  if (wait !== null) return { ok: false, reply: failure("rate_limited", "one request every 2 s", { retryAfterS: wait }) };
  if (!route.scopes.includes(who.scope)) return { ok: false, reply: failure("forbidden_scope", "not for this token") };
  let agent = null;
  if (who.scope === "agent" && route.agentHeaders) {
    const context = agentContext(req.headersDistinct, deps.join.sha256);
    if ("kind" in context) return { ok: false, reply: context };
    agent = context;
  }
  const judge = deps.judge ?? null;
  const ctx = { store: deps.store, join: deps.join, judge, who, agent, headers: req.headersDistinct, body: undefined, param };
  return { ok: true, ctx };
}

async function withBody(req: IncomingMessage, route: Route, ctx: HandlerContext): Promise<Reply> {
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

async function handle(req: IncomingMessage, res: ServerResponse, deps: DeskHttpDeps, limiter: RateLimiter) {
  const pathname = pathOf(req.url ?? "/");
  if (pathname === null) return send(res, failure("bad_request", "malformed request target"));
  const match = matchRoute(req.method ?? "", pathname);
  if (match === null) return send(res, failure("not_found", "no such endpoint"));
  const gate = admit(req, match.route, match.param, deps, limiter);
  if (!gate.ok) return send(res, gate.reply);
  return send(res, await withBody(req, match.route, gate.ctx));
}

export function createDeskHttpServer(deps: DeskHttpDeps): Server {
  const limiter = new RateLimiter();
  const options = { requestTimeout: REQUEST_TIMEOUT_MS, headersTimeout: HEADERS_TIMEOUT_MS };
  const server = createServer(options, (req, res) => {
    handle(req, res, deps, limiter).catch((error: unknown) => {
      if (res.headersSent) return void res.destroy();
      if (isBusy(error)) return send(res, failure("unavailable", "the desk is busy", { retryAfterS: BUSY_RETRY_S }));
      return sendInternalError(res);
    });
  });
  if (deps.judge !== undefined) server.on("close", startJudgeLoop(deps.store, deps.judge, deps.clock));
  return server;
}
