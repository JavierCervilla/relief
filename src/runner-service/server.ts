/**
 * The `relevo-runner` HTTP server (RELE-57), on `node:http` alone: the only
 * process with Docker, so the desk never holds the Docker socket. It answers
 * `GET /health` to anyone and `POST /run` to whoever holds the shared
 * secret, in order: route (404), bearer secret (401, no detail), one run at
 * a time (503), body cap (413) and schema (400), the run, and the answer's
 * own schema and cap (a lost RunResult when it does not fit). A client that
 * hangs up aborts the run's signal. It sees no store, no agent token and no
 * GitHub token: a request carries a commit and an argv, nothing else.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import {
  createServer, type IncomingMessage, type Server, type ServerResponse,
} from "node:http";

import type { RunnerPort, RunResult } from "../desk/ports.js";
import { lost } from "../desk/runner/result.js";
import {
  HEALTH_PATH, MAX_RESULT_BYTES, MAX_RUN_BODY_BYTES, RUN_PATH,
  RunRequestWireSchema, RunResultSchema,
} from "../desk/runner/wire.js";
import { readJsonBody } from "../http/body.js";

export interface RunnerServerDeps {
  runner: RunnerPort;
  /** RELEVO_RUNNER_SECRET, already validated; never logged or echoed. */
  secret: string;
}

/** Headers and the whole request body within these; the run takes its own. */
const REQUEST_TIMEOUT_MS = 30_000;
const HEADERS_TIMEOUT_MS = 10_000;

const digest = (value: string): Buffer =>
  createHash("sha256").update(value, "utf8").digest();

/**
 * Whether the request carries `Bearer <secret>`, compared in constant time
 * on equal-length digests: neither the length nor a prefix leaks.
 */
function authorized(req: IncomingMessage, expected: Buffer): boolean {
  const header = req.headers.authorization ?? "";
  const presented = header.startsWith("Bearer ") ? header.slice(7) : "";
  return timingSafeEqual(digest(presented), expected);
}

function reply(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

/** The answer on the wire: the result if it fits its schema and cap. */
function wireResult(result: RunResult): RunResult {
  const parsed = RunResultSchema.safeParse(result);
  if (!parsed.success) {
    return lost("runner service: the run's result is not a RunResult");
  }
  if (Buffer.byteLength(JSON.stringify(parsed.data)) > MAX_RESULT_BYTES) {
    return lost(`runner service: the result is over ${MAX_RESULT_BYTES} bytes`);
  }
  return result;
}

/** The run, with a signal that fires when the client hangs up. */
async function runFor(
  req: IncomingMessage,
  res: ServerResponse,
  runner: RunnerPort,
): Promise<void> {
  const body = await readJsonBody(req, MAX_RUN_BODY_BYTES);
  if (!body.ok) {
    res.setHeader("Connection", "close");
    return reply(res, body.why === "too_large" ? 413 : 400, { error: body.why });
  }
  const request = RunRequestWireSchema.safeParse(body.value);
  if (!request.success) return reply(res, 400, { error: "bad_request" });
  const hangUp = new AbortController();
  res.on("close", () => {
    if (!res.writableFinished) hangUp.abort();
  });
  const result = await runner.run({ ...request.data, signal: hangUp.signal });
  if (hangUp.signal.aborted) return void res.destroy();
  reply(res, 200, wireResult(result));
}

/**
 * One run at a time: the only caller, intake, runs its three runs one after
 * another, and the Docker runner bounds each run's disk but not how many
 * run at once. The slot stays taken until the run settles, also after its
 * client hung up, so an aborted run still counts until its container goes.
 */
export function createRunnerServer(deps: RunnerServerDeps): Server {
  const expected = digest(deps.secret);
  let running = false;
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const path = (req.url ?? "").split("?")[0];
    if (req.method === "GET" && path === HEALTH_PATH) {
      return reply(res, 200, { ok: true });
    }
    if (req.method !== "POST" || path !== RUN_PATH) {
      return reply(res, 404, { error: "not_found" });
    }
    if (!authorized(req, expected)) {
      return reply(res, 401, { error: "unauthorized" });
    }
    if (running) return reply(res, 503, { error: "busy" });
    running = true;
    try {
      await runFor(req, res, deps.runner);
    } finally {
      running = false;
    }
  };
  const options = {
    requestTimeout: REQUEST_TIMEOUT_MS, headersTimeout: HEADERS_TIMEOUT_MS,
  };
  return createServer(options, (req, res) => {
    handle(req, res).catch(() => {
      if (res.headersSent) return void res.destroy();
      reply(res, 500, { error: "internal_error" });
    });
  });
}
