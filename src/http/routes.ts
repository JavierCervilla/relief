/**
 * The endpoints of this release of `relevo.desk/v1` (RELE-9, RELE-10, RELE-11, RELE-13, RELE-38, RELE-17, RELE-39, RELE-40,
 * RELE-30, RELE-41, RELE-52, RELE-71, RELE-85) and who may
 * call each.
 */

import {
  BeatRequestSchema,
  NextRequestSchema,
  ProposalRequestSchema,
  ReleaseRequestSchema,
  ReproDeliverySchema,
  StatusResponseSchema,
  SubmitRequestSchema,
} from "../desk/protocol.js";
import { PublishRequestSchema, RejectRequestSchema, WithdrawRequestSchema } from "../desk/decide-protocol.js";
import { ReproDecisionRequestSchema } from "../desk/dispute-protocol.js";
import { FeatureRequestBodySchema, FeatureRequestDecisionBodySchema } from "../desk/feature-request-protocol.js";
import { IssueTokenRequestSchema, MintTokenRequestSchema } from "../desk/token-protocol.js";
import { adversarialPendingHandler, reproDeliveryHandler } from "./adversary-handlers.js";
import { attemptsHandler } from "./attempts.js";
import { publishHandler, rejectHandler, withdrawHandler } from "./decide-handlers.js";
import { decisionsHandler } from "./decisions-handler.js";
import {
  featureRequestDecisionHandler,
  featureRequestHandler,
  featureRequestsHandler,
  requestFeatureHandler,
} from "./feature-request-handlers.js";
import { reproDecisionHandler, reprosHandler } from "./dispute-handlers.js";
import { inboxHandler, unitHandler, unitsHandler, unitSubmissionsHandler } from "./readings-handlers.js";
import { keptReprosHandler } from "./kept-repros.js";
import { agentHandle, beatHandler, nextHandler, releaseHandler } from "./lease-handlers.js";
import { proposeHandler } from "./propose-handler.js";
import { json, type Reply } from "./reply.js";
import type { HandlerContext, Route, TokenRoute } from "./route-types.js";
import { endSessionHandler, exchange, loginClientHandler, sessionHandler } from "./session.js";
import { submissionHandler, submitHandler } from "./submit-handlers.js";
import { issueTokenHandler, mintTokenHandler, revokeTokenHandler, tokensHandler } from "./token-handlers.js";

export const JOIN_SHA256_HEADER = "X-Relevo-Join-Sha256";
const AGENT = ["agent"] as const;
const ANY_SCOPE = ["agent", "reader", "human"] as const;
const ADVERSARY = ["adversary"] as const;
const HUMAN = ["human"] as const;
/**
 * The agent that proposes units (RELE-52): `POST /desk/v1/units` and
 * `join`, nothing else. It reads no unit, not even its own: a proposal is
 * unapproved text, for a person to read.
 */
const PROPOSER = ["proposer"] as const;
/**
 * JOIN.md is the desk's only instructions; the MCP reads it before any
 * tool call, a proposer's too.
 */
const JOIN_SCOPES = [...ANY_SCOPE, "proposer", "maintainer"] as const;
/** What a person decided is read by people and by any client with a read token, never by agents. */
const READERS = ["reader", "human"] as const;
/** The lists a maintainer (RELE-51) decides from: what waits for a decision, as a person reads it. */
const DECIDER_READERS = [...READERS, "maintainer"] as const;
/** Who publishes, rejects and withdraws a unit: a person, or a maintainer in a person's name (RELE-51). */
const UNIT_DECIDERS = ["human", "maintainer"] as const;
/** Who asks for a feature (RELE-71): every agent of the desk, whatever it does there. */
const REQUESTERS = ["agent", "adversary", "proposer"] as const;
/** Feature requests are read by readers and people (all) and by their requesters (their own). */
const FEATURE_READERS = [...REQUESTERS, ...READERS] as const;

function statusHandler(ctx: HandlerContext): Reply {
  return json(200, ctx.store.status(agentHandle(ctx)), StatusResponseSchema);
}

function joinHandler(ctx: HandlerContext): Reply {
  return {
    kind: "text",
    status: 200,
    text: ctx.join.text,
    contentType: "text/markdown; charset=utf-8",
    headers: { [JOIN_SHA256_HEADER]: ctx.join.sha256 },
  };
}

const PROPOSE_ROUTE: Route = {
  scopes: PROPOSER,
  body: ProposalRequestSchema,
  agentHeaders: false,
  run: proposeHandler,
};

const lease = (body: TokenRoute["body"], run: TokenRoute["run"]): Route => ({ scopes: AGENT, body, agentHeaders: true, run });
/** A person's own session (RELE-38): only a session cookie reaches it, never a `desk-token` human token. */
const session = (run: TokenRoute["run"], body: TokenRoute["body"] = null): Route => ({
  scopes: HUMAN,
  body,
  agentHeaders: false,
  sessionOnly: true,
  run,
});

const ROUTES = new Map<string, Route>([
  ["POST /desk/v1/next", lease(NextRequestSchema, nextHandler)],
  ["POST /desk/v1/beat", lease(BeatRequestSchema, beatHandler)],
  ["POST /desk/v1/release", lease(ReleaseRequestSchema, releaseHandler)],
  ["POST /desk/v1/submit", lease(SubmitRequestSchema, submitHandler)],
  ["GET /desk/v1/status", lease(null, statusHandler)],
  ["GET /desk/v1/join", { scopes: JOIN_SCOPES, body: null, agentHeaders: false, run: joinHandler }],
  ["POST /desk/v1/units", PROPOSE_ROUTE],
  ["GET /desk/v1/adversarial/pending", { scopes: ADVERSARY, body: null, agentHeaders: false, run: adversarialPendingHandler }],
  ["POST /desk/v1/adversarial/repros", { scopes: ADVERSARY, body: ReproDeliverySchema, agentHeaders: false, run: reproDeliveryHandler }],
  ["GET /desk/v1/decisions", { scopes: READERS, body: null, agentHeaders: false, run: decisionsHandler }],
  ["GET /desk/v1/units", { scopes: DECIDER_READERS, body: null, agentHeaders: false, run: unitsHandler }],
  ["GET /desk/v1/inbox", { scopes: DECIDER_READERS, body: null, agentHeaders: false, run: inboxHandler }],
  ["GET /desk/v1/repros", { scopes: READERS, body: null, agentHeaders: false, run: reprosHandler }],
  ["POST /desk/v1/feature-requests", { scopes: REQUESTERS, body: FeatureRequestBodySchema, agentHeaders: false, run: requestFeatureHandler }],
  ["GET /desk/v1/feature-requests", { scopes: FEATURE_READERS, body: null, agentHeaders: false, run: featureRequestsHandler }],
  ["POST /desk/v1/session", { scopes: ["person"], exchange }],
  ["GET /desk/v1/login", { scopes: ["public"], serve: loginClientHandler }],
  ["GET /desk/v1/session", session(sessionHandler)],
  ["DELETE /desk/v1/session", session(endSessionHandler)],
  ["GET /desk/v1/tokens", session(tokensHandler)],
  ["POST /desk/v1/tokens", session(mintTokenHandler, MintTokenRequestSchema)],
  ["POST /desk/v1/tokens/issue", { scopes: ["issuer"], body: IssueTokenRequestSchema, agentHeaders: false, run: issueTokenHandler }],
]);
/** A unit, to an agent fenced and to a reader, a person or a maintainer (RELE-51) whole, with its approval hash. */
const UNIT_READERS = [...ANY_SCOPE, "maintainer"] as const;
const UNIT_ROUTE: Route = { scopes: UNIT_READERS, body: null, agentHeaders: true, run: unitHandler };
/** Earlier attempts, fenced (I9). Readers and humans already read them whole in the unit's JSON. */
const ATTEMPTS_ROUTE: Route = lease(null, attemptsHandler);
/** The repros the unit keeps, fenced (RELE-30): what J6 runs again on its next submission. */
const KEPT_REPROS_ROUTE: Route = lease(null, keptReprosHandler);
/** Every submission of a unit (RELE-39), as JSON: readers and people only. */
const UNIT_SUBMISSIONS_ROUTE: Route = { scopes: READERS, body: null, agentHeaders: false, run: unitSubmissionsHandler };
/**
 * A person's decision on a unit (RELE-40) or on a dispute (RELE-30): people only, a session that
 * names them (the handler refuses a `desk-token` human token, which names nobody).
 */
const decision = (body: TokenRoute["body"], run: TokenRoute["run"]): Route => ({ scopes: HUMAN, body, agentHeaders: false, run });
/** A decision on a unit (RELE-40): a person's session, or a maintainer token in its person's name (RELE-51). */
const unitDecision = (body: TokenRoute["body"], run: TokenRoute["run"]): Route => ({ scopes: UNIT_DECIDERS, body, agentHeaders: false, run });
/** A submission, to its sender only. */
const SUBMISSION_ROUTE: Route = lease(null, submissionHandler);

/**
 * Every route as «METHOD path», with `:id` where it takes one. It is what `matchRoute` serves and what
 * the README documents (RELE-33). The `:id` routes are tried in this order and the first match wins,
 * so `/units/:id/attempts`, `/units/:id/repros`, `/units/:id/submissions` and the decisions of RELE-40 go before `/units/:id`.
 * `/repros/:id/decision` (RELE-30) shares its prefix with no other route. RELE-71's
 * `/feature-requests/:id/decision` goes before `/feature-requests/:id` for the same reason.
 */
export const ROUTE_TABLE: ReadonlyMap<string, Route> = new Map([
  ...ROUTES,
  ["GET /desk/v1/units/:id/attempts", ATTEMPTS_ROUTE],
  ["GET /desk/v1/units/:id/repros", KEPT_REPROS_ROUTE],
  ["GET /desk/v1/units/:id/submissions", UNIT_SUBMISSIONS_ROUTE],
  ["POST /desk/v1/units/:id/publish", unitDecision(PublishRequestSchema, publishHandler)],
  ["POST /desk/v1/units/:id/reject", unitDecision(RejectRequestSchema, rejectHandler)],
  ["POST /desk/v1/units/:id/withdraw", unitDecision(WithdrawRequestSchema, withdrawHandler)],
  ["POST /desk/v1/repros/:id/decision", decision(ReproDecisionRequestSchema, reproDecisionHandler)],
  ["POST /desk/v1/feature-requests/:id/decision", decision(FeatureRequestDecisionBodySchema, featureRequestDecisionHandler)],
  ["GET /desk/v1/feature-requests/:id", { scopes: FEATURE_READERS, body: null, agentHeaders: false, run: featureRequestHandler }],
  ["GET /desk/v1/units/:id", UNIT_ROUTE],
  ["GET /desk/v1/submissions/:id", SUBMISSION_ROUTE],
  ["DELETE /desk/v1/tokens/:id", session(revokeTokenHandler)],
]);

interface ParamRoute {
  method: string;
  prefix: string;
  suffix: string;
  route: Route;
}

/** The `:id` routes of `ROUTE_TABLE`, split around their `:id`: the path matches any id, even an empty one. */
const PARAM_ROUTES: readonly ParamRoute[] = [...ROUTE_TABLE]
  .filter(([name]) => name.includes(":id"))
  .map(([name, route]) => {
    const [method = "", path = ""] = name.split(" ");
    const [prefix = "", suffix = ""] = path.split(":id");
    return { method, prefix, suffix, route };
  });

export function matchRoute(method: string, pathname: string): { route: Route; param: string } | null {
  const exact = ROUTES.get(`${method} ${pathname}`);
  if (exact !== undefined) return { route: exact, param: "" };
  for (const p of PARAM_ROUTES) {
    if (method === p.method && pathname.startsWith(p.prefix) && pathname.endsWith(p.suffix)) {
      return { route: p.route, param: pathname.slice(p.prefix.length, pathname.length - p.suffix.length) };
    }
  }
  return null;
}
