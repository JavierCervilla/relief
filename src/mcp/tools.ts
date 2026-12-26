/**
 * The ten desk tools (design doc RELE-4 §3, «Binding MCP»): `desk_join`, `desk_next`, `desk_beat`,
 * `desk_release`, `desk_submit`, `desk_unit`, `desk_status`, for a proposer token `propose_unit`
 * (RELE-52), and `request_feature` and `feature_requests` (RELE-71). Each is one request to the desk HTTP
 * API and decides nothing: its input schema is the contract's request body, and its output is the
 * desk's answer, as data, checked against the contract before any of it is shown.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import {
  FeatureRequestBodySchema,
  FeatureRequestListSchema,
  FeatureRequestSchema,
  FeatureRequestStateSchema,
} from "../desk/feature-request-protocol.js";
import { LeaseIdSchema, PullRequestUrlSchema, Sha1Hex, SubmissionIdSchema, UnitIdSchema } from "../desk/primitives.js";
import {
  BeatRequestSchema,
  BeatResponseSchema,
  ErrorResponseSchema,
  GoneResponseSchema,
  IdempotencyKeySchema,
  NextRequestSchema,
  NextResponseSchema,
  ProposalRequestSchema,
  ProposalResponseSchema,
  ReleasedResponseSchema,
  ReleaseRequestSchema,
  StatusResponseSchema,
  SubmissionResponseSchema,
  SubmitRequestSchema,
  SubmitResponseSchema,
} from "../desk/protocol.js";
import { UnitViewSchema } from "../desk/readings.js";
import type { McpConfig } from "./config.js";
import { DeskClient, type DeskAnswer, type NoAnswer } from "./desk-client.js";
import { isFencedAttemptsText } from "./attempts-form.js";
import { isFencedReprosText } from "./repros-form.js";
import { featureRequestParts, renderParts, submissionParts, unitParts, type Parts } from "./render.js";

const GONE = 410;
/** The schema each status of an endpoint must match; any other status >= 400 is an error body. */
type Accept = Record<number, z.ZodType>;
type Split = (body: unknown) => Parts;

/** What the client takes besides its configuration; tests shorten the timeout and fix the clock. */
export interface ClientOptions {
  fetchImpl: typeof fetch;
  timeoutMs: number;
  now: () => number;
}

/** The type of the texts the desk fences itself. */
const ATTEMPTS_TYPE_RE = /^text\/plain\s*(?:;|$)/i;

/** `text/plain`, and the fenced form `GET /units/:id/attempts` gives it (see `isFencedAttemptsText`). */
function isFencedAttempts(answer: DeskAnswer, unitId: string): boolean {
  const typed = ATTEMPTS_TYPE_RE.test(answer.headers.get("content-type") ?? "");
  return typed && isFencedAttemptsText(answer.text, unitId);
}

const plain: Split = (body) => ({ owned: body, fenced: [] });

function textResult(text: string, isError: boolean): CallToolResult {
  return { content: [{ type: "text", text }], isError };
}

/** The desk's answer as tool output. A body outside the contract is not shown at all. */
function fromDesk(answer: DeskAnswer | NoAnswer, request: string, accept: Accept, split: Split = plain): CallToolResult {
  if ("failed" in answer) return textResult(answer.failed, true);
  // A number from the HTTP header, never text: shown even when the body is not the desk's (a proxy's 429).
  const wait = answer.retryAfterS === null ? "" : ` Retry-After: ${answer.retryAfterS} s.`;
  const schema = accept[answer.status] ?? (answer.status >= 400 && answer.status !== GONE ? ErrorResponseSchema : null);
  const parsed = schema?.safeParse(answer.json);
  if (parsed?.success !== true) {
    const outside = `The desk answered HTTP ${answer.status} to ${request}, outside the contract; nothing of it is shown.`;
    return textResult(`${outside}${wait}`, true);
  }
  const head = `The desk answered HTTP ${answer.status} to ${request}.${wait}`;
  // Only a success carries a unit; an error body is the desk's own words.
  const parts = answer.status < 300 ? split(parsed.data) : plain(parsed.data);
  return textResult(renderParts(head, parts), answer.status >= 400);
}

const nextSplit: Split = (body) => {
  const answer = NextResponseSchema.parse(body);
  if (answer.lease === null) return plain(answer);
  const unit = unitParts(answer.unit);
  return { owned: { lease: answer.lease, unit: unit.owned }, fenced: unit.fenced };
};

const DeskNextInput = z
  .object({
    ...NextRequestSchema.shape,
    idempotency_key: IdempotencyKeySchema.optional().describe(
      "Reuse a key to replay the same request; a fresh one is generated when absent",
    ),
  })
  .strict();
const DeskUnitInput = z
  .object({
    unit_id: UnitIdSchema,
    attempts: z.boolean().optional().describe("true: the earlier attempts on the unit, fenced, instead of the unit"),
    repros: z.boolean().optional().describe("true: the repros the judge runs on every submission of the unit, fenced, instead of the unit"),
  })
  .strict();
const DeskSubmitInput = z
  .object({
    lease_id: LeaseIdSchema.optional(),
    pr_url: PullRequestUrlSchema.optional(),
    head_sha: Sha1Hex.optional(),
    idempotency_key: IdempotencyKeySchema.optional().describe(
      "Repeat a submit with the key its answer named to judge it again; a fresh one is generated when absent",
    ),
    submission_id: SubmissionIdSchema.optional().describe("Alone: read that submission's verdict instead of submitting"),
  })
  .strict();
const NoInput = z.object({}).strict();

type Register = (server: McpServer, desk: DeskClient) => void;

const registerJoin: Register = (server, desk) =>
  server.registerTool(
    "desk_join",
    { description: "Read JOIN.md, the desk's only instructions. Call it first, and again after 409 join_outdated.", inputSchema: NoInput },
    async () => {
      const answer = await desk.join();
      if ("failed" in answer || answer.status !== 200) return fromDesk(answer, "GET /desk/v1/join", {});
      return textResult(`JOIN.md as the desk serves it (sha256 ${answer.bodySha256}):\n\n${answer.text}`, false);
    },
  );

const registerNext: Register = (server, desk) =>
  server.registerTool(
    "desk_next",
    { description: "POST /desk/v1/next: lease a unit, or learn why there is none.", inputSchema: DeskNextInput },
    async ({ idempotency_key, ...body }) => {
      const key = idempotency_key ?? crypto.randomUUID();
      const answer = await desk.call("POST", "/desk/v1/next", body, { "idempotency-key": key });
      return fromDesk(answer, "POST /desk/v1/next", { 200: NextResponseSchema }, nextSplit);
    },
  );

const registerBeat: Register = (server, desk) =>
  server.registerTool(
    "desk_beat",
    { description: "POST /desk/v1/beat: keep a lease alive. 410 means stop.", inputSchema: BeatRequestSchema },
    async (body) =>
      fromDesk(await desk.call("POST", "/desk/v1/beat", body), "POST /desk/v1/beat", {
        200: BeatResponseSchema,
        [GONE]: GoneResponseSchema,
      }),
  );

const registerRelease: Register = (server, desk) =>
  server.registerTool(
    "desk_release",
    { description: "POST /desk/v1/release: give a lease back, with the reason.", inputSchema: ReleaseRequestSchema },
    async (body) =>
      fromDesk(await desk.call("POST", "/desk/v1/release", body), "POST /desk/v1/release", {
        200: ReleasedResponseSchema,
        [GONE]: GoneResponseSchema,
      }),
  );

/** The unit's kept repros, as the desk fenced them: passed on only in the shape the desk gives them. */
async function readRepros(desk: DeskClient, unitId: string): Promise<CallToolResult> {
  const path = `/desk/v1/units/${unitId}/repros`;
  const answer = await desk.call("GET", path);
  if ("failed" in answer || answer.status !== 200) return fromDesk(answer, `GET ${path}`, {});
  const type = answer.headers.get("content-type") ?? "";
  if (!ATTEMPTS_TYPE_RE.test(type) || !isFencedReprosText(answer.text, unitId)) {
    return textResult(`The desk answered HTTP 200 to GET ${path}, not as fenced repros; nothing of it is shown.`, true);
  }
  return textResult(`The desk answered HTTP 200 to GET ${path}.\n\n${answer.text}`, false);
}

const registerUnit: Register = (server, desk) =>
  server.registerTool(
    "desk_unit",
    {
      description:
        "GET /desk/v1/units/:id, or with attempts: true its earlier attempts, or with repros: true the repros it keeps.",
      inputSchema: DeskUnitInput,
    },
    async ({ unit_id, attempts, repros }) => {
      if (attempts === true && repros === true) return textResult("desk_unit takes attempts or repros, not both", true);
      if (repros === true) return readRepros(desk, unit_id);
      const path = `/desk/v1/units/${unit_id}${attempts === true ? "/attempts" : ""}`;
      const answer = await desk.call("GET", path);
      // The desk fenced the attempts itself, one nonce per response: its text goes as it came, but
      // only when it has the shape the desk gives it.
      if (attempts === true && !("failed" in answer) && answer.status === 200) {
        if (!isFencedAttempts(answer, unit_id)) {
          return textResult(`The desk answered HTTP 200 to GET ${path}, not as fenced attempts; nothing of it is shown.`, true);
        }
        return textResult(`The desk answered HTTP 200 to GET ${path}.\n\n${answer.text}`, false);
      }
      const split: Split = (body) => unitParts(UnitViewSchema.parse(body));
      return fromDesk(answer, `GET ${path}`, attempts === true ? {} : { 200: UnitViewSchema }, split);
    },
  );

const SUBMIT_USAGE = "desk_submit takes lease_id, pr_url and head_sha (and idempotency_key), or submission_id alone";
const submissionSplit: Split = (body) => submissionParts(SubmissionResponseSchema.parse(body));

const registerSubmit: Register = (server, desk) =>
  server.registerTool(
    "desk_submit",
    {
      description:
        "POST /desk/v1/submit: submit a lease's pull request to the judge; its head branch must be " +
        "relevo/leases/<lease_id>. With submission_id alone, read its verdict.",
      inputSchema: DeskSubmitInput,
    },
    async ({ submission_id, idempotency_key, ...body }) => {
      if (submission_id !== undefined) {
        if (Object.keys(body).length > 0 || idempotency_key !== undefined) return textResult(SUBMIT_USAGE, true);
        const path = `/desk/v1/submissions/${submission_id}`;
        return fromDesk(await desk.call("GET", path), `GET ${path}`, { 200: SubmissionResponseSchema }, submissionSplit);
      }
      const request = SubmitRequestSchema.safeParse(body);
      if (!request.success) return textResult(SUBMIT_USAGE, true);
      const key = idempotency_key ?? crypto.randomUUID();
      const answer = await desk.call("POST", "/desk/v1/submit", request.data, { "idempotency-key": key });
      return fromDesk(answer, `POST /desk/v1/submit with Idempotency-Key ${key}`, { 202: SubmitResponseSchema });
    },
  );

const registerStatus: Register = (server, desk) =>
  server.registerTool(
    "desk_status",
    { description: "GET /desk/v1/status: your leases, cooldowns and precision.", inputSchema: NoInput },
    async () => fromDesk(await desk.call("GET", "/desk/v1/status"), "GET /desk/v1/status", { 200: StatusResponseSchema }),
  );

/**
 * `POST /desk/v1/units` (RELE-52): the contract's proposal, as is. The
 * answer carries only the desk's own words: the unit's id, its state and
 * the repo's required checks.
 */
const registerPropose: Register = (server, desk) =>
  server.registerTool(
    "propose_unit",
    {
      description:
        "POST /desk/v1/units: propose a unit (proposer token). It waits in " +
        "proposed until a person publishes it.",
      inputSchema: ProposalRequestSchema,
    },
    async (body) => {
      const answer = await desk.call("POST", "/desk/v1/units", body);
      return fromDesk(answer, "POST /desk/v1/units", {
        201: ProposalResponseSchema,
      });
    },
  );

const FEATURE_REQUESTS = "/desk/v1/feature-requests";

const requestSplit: Split = (body) => {
  const parts = featureRequestParts([FeatureRequestSchema.parse(body)], () => "feature_request");
  return { owned: (parts.owned as unknown[])[0], fenced: parts.fenced };
};

const listSplit: Split = (body) => {
  const parts = featureRequestParts(FeatureRequestListSchema.parse(body).feature_requests, (i) => `feature_requests[${i}]`);
  return { owned: { feature_requests: parts.owned }, fenced: parts.fenced };
};

/** `POST /desk/v1/feature-requests` (RELE-71): the contract's body, as is; who asks is the token. */
const registerRequestFeature: Register = (server, desk) =>
  server.registerTool(
    "request_feature",
    {
      description:
        "POST /desk/v1/feature-requests: ask the desk's people for something you lack (a tool, a " +
        "permission, a fix to the desk). A person marks it accepted or dismissed, with a reason.",
      inputSchema: FeatureRequestBodySchema,
    },
    async (body) =>
      fromDesk(await desk.call("POST", FEATURE_REQUESTS, body), `POST ${FEATURE_REQUESTS}`, { 201: FeatureRequestSchema }, requestSplit),
  );

const FeatureRequestsInput = z.object({ state: FeatureRequestStateSchema.optional() }).strict();

/** `GET /desk/v1/feature-requests` (RELE-71): your own requests, newest first, with each person's mark. */
const registerFeatureRequests: Register = (server, desk) =>
  server.registerTool(
    "feature_requests",
    {
      description: "GET /desk/v1/feature-requests: your requests, newest first, and the answer a person gave each.",
      inputSchema: FeatureRequestsInput,
    },
    async ({ state }) => {
      const path = state === undefined ? FEATURE_REQUESTS : `${FEATURE_REQUESTS}?state=${state}`;
      return fromDesk(await desk.call("GET", path), `GET ${path}`, { 200: FeatureRequestListSchema }, listSplit);
    },
  );

export const DESK_TOOLS = [
  "desk_join",
  "desk_next",
  "desk_beat",
  "desk_release",
  "desk_submit",
  "desk_unit",
  "desk_status",
  "propose_unit",
  "request_feature",
  "feature_requests",
] as const;

/** Registers the ten tools, all talking to the desk through one client. */
export function registerDeskTools(server: McpServer, config: McpConfig, client: Partial<ClientOptions> = {}): void {
  const desk = new DeskClient(config, client.fetchImpl, client.timeoutMs, client.now);
  const all = [
    registerJoin,
    registerNext,
    registerBeat,
    registerRelease,
    registerSubmit,
    registerUnit,
    registerStatus,
    registerPropose,
    registerRequestFeature,
    registerFeatureRequests,
  ];
  for (const register of all) {
    register(server, desk);
  }
}
