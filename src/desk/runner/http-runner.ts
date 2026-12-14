/**
 * `RunnerPort` over HTTP (RELE-57): the desk asks the `relevo-runner`
 * service, the only process with Docker, to run. The request's signal
 * aborts the fetch, and the service aborts the run when the connection
 * drops. Anything but a whole, valid answer within its cap (no answer, a
 * timeout, a status that is not 2xx, a redirect, a body over
 * MAX_RESULT_BYTES or not a RunResult) is a lost RunResult: the runner's
 * fault, never a verdict on the agent. The secret goes only in the
 * `authorization` header; no error names it, nor the error's own text.
 */

import { discard, readCapped } from "../github/api.js";
import type { RunnerPort, RunRequest, RunResult } from "../ports.js";
import { lost } from "./result.js";
import {
  MAX_RESULT_BYTES, RUN_PATH, RunResultSchema, toRunResult,
} from "./wire.js";

/**
 * A backstop for a connection that never answers: a run's own limits
 * (install 10 min, test 5 min by default) end it well before this.
 */
export const RUNNER_CALL_MS = 30 * 60 * 1000;

export interface HttpRunnerOptions {
  /** RELEVO_RUNNER_URL: the service's base URL, on the internal network. */
  url: string;
  /** RELEVO_RUNNER_SECRET; never logged or echoed. */
  secret: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

const CANCELLED = "runner service: cancelled: the caller stopped waiting";

/** A function, not an inline test: TS would keep a check's narrowing across an await. */
const aborted = (signal: AbortSignal | undefined): boolean =>
  signal?.aborted === true;

export class HttpRunner implements RunnerPort {
  readonly #endpoint: URL;
  readonly #secret: string;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;

  constructor(options: HttpRunnerOptions) {
    this.#endpoint = new URL(RUN_PATH, options.url);
    this.#secret = options.secret;
    this.#fetch = options.fetch ?? fetch;
    this.#timeoutMs = options.timeoutMs ?? RUNNER_CALL_MS;
  }

  async run(request: RunRequest): Promise<RunResult> {
    if (aborted(request.signal)) return lost(CANCELLED);
    const deadline = AbortSignal.timeout(this.#timeoutMs);
    const signal = request.signal === undefined
      ? deadline
      : AbortSignal.any([deadline, request.signal]);
    try {
      return await this.#call(request, signal);
    } catch {
      // Fixed words, never the error's text: it could carry what it saw.
      if (aborted(request.signal)) return lost(CANCELLED);
      if (deadline.aborted) {
        return lost(`runner service: no answer within ${this.#timeoutMs} ms`);
      }
      return lost("runner service: could not reach it, or it hung up");
    }
  }

  async #call(request: RunRequest, signal: AbortSignal): Promise<RunResult> {
    const { repo, commit, command, argv } = request;
    const res = await this.#fetch(this.#endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.#secret}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ repo, commit, command, argv }),
      redirect: "manual",
      signal,
    });
    if (res.status < 200 || res.status > 299) {
      discard(res);
      return lost(`runner service: HTTP ${res.status}`);
    }
    const body = await readCapped(res, MAX_RESULT_BYTES);
    if (body === null) {
      return lost(`runner service: the answer is over ${MAX_RESULT_BYTES} bytes`);
    }
    return parseAnswer(body);
  }
}

function parseAnswer(body: Uint8Array): RunResult {
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(body).toString("utf8"));
  } catch {
    return lost("runner service: the answer is not JSON");
  }
  const parsed = RunResultSchema.safeParse(json);
  if (!parsed.success) {
    return lost("runner service: the answer is not a RunResult");
  }
  return toRunResult(parsed.data);
}
