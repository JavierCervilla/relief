/**
 * The HTTP side of `relevo-mcp`: one tool call is one request to the desk, with the global `fetch`.
 *
 * It owns no rule of the desk. A `410`, `409` or `429` is the desk's answer and goes back as it
 * came: it is never retried, waited out or turned into something else. What it adds is what every
 * request must carry: the bearer token, `X-Relevo-Model`, `X-Relevo-Harness` and the sha256 of the
 * JOIN.md this session read through `desk_join` (design doc RELE-4 §3). And it keeps the token in:
 * any answer or error that carries it has it replaced before a tool can show it.
 */

import { createHash } from "node:crypto";

import type { McpConfig } from "./config.js";

/** What the desk answered. `text` is the raw body; `json` is set when the desk sent JSON. */
export interface DeskAnswer {
  status: number;
  text: string;
  json: unknown;
  /** `Retry-After`, in seconds, when the desk sent one. */
  retryAfterS: number | null;
  /** The sha256 of the body's bytes, as sent (a decoded text could have lost a BOM). */
  bodySha256: string;
  headers: Headers;
}

/** The request never got an answer: the desk is unreachable, or the call was refused before sending. */
export interface NoAnswer {
  failed: string;
}

export const JOIN_PATH = "/desk/v1/join";
/** A tool call waits this long for the desk by default, then reports it as unreachable. */
export const REQUEST_TIMEOUT_MS = 30_000;
/** What `desk_join` takes for JOIN.md: the types the desk serves it with. */
const JOIN_TYPE_RE = /^text\/(?:markdown|plain)\s*(?:;|$)/i;

const NOT_JOIN =
  "GET /desk/v1/join answered 200 with something that is not the desk's JOIN.md (text/markdown or " +
  "text/plain whose sha256 is the desk's own X-Relevo-Join-Sha256); nothing of it is shown, and the " +
  "other tools stay locked until desk_join reads the real one";

export class DeskClient {
  readonly #config: McpConfig;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;
  /** The clock an HTTP-date `Retry-After` is read against, in ms since the epoch. */
  readonly #now: () => number;
  /** The sha256 of the JOIN.md read by the last `desk_join` that got it; null until then. */
  #joinSha256: string | null = null;

  constructor(config: McpConfig, fetchImpl: typeof fetch = fetch, timeoutMs = REQUEST_TIMEOUT_MS, now = Date.now) {
    this.#config = config;
    this.#fetch = fetchImpl;
    this.#timeoutMs = timeoutMs;
    this.#now = now;
  }

  /**
   * `GET /desk/v1/join`. Only the desk's JOIN.md sets the sha256 the following requests send: a 200
   * of another type (a web page behind a wrong URL) or whose bytes are not the ones the desk itself
   * declares is refused, and the session keeps the JOIN.md it had, if any.
   */
  async join(): Promise<DeskAnswer | NoAnswer> {
    const answer = await this.#send("GET", JOIN_PATH, { authorization: `Bearer ${this.#config.token}` });
    if ("failed" in answer || answer.status !== 200) return answer;
    const typed = JOIN_TYPE_RE.test(answer.headers.get("content-type") ?? "");
    if (!typed || answer.headers.get("x-relevo-join-sha256") !== answer.bodySha256) return { failed: NOT_JOIN };
    this.#joinSha256 = answer.bodySha256;
    return answer;
  }

  /**
   * One agent request. Before any `desk_join` it is not sent: the desk would refuse it for lack of a
   * JOIN.md hash, and the only honest hash is the one of a file this session has read.
   */
  async call(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
    extra: Record<string, string> = {},
  ): Promise<DeskAnswer | NoAnswer> {
    if (this.#joinSha256 === null) {
      return { failed: "call desk_join first: JOIN.md is the only source of instructions, and every request carries its sha256" };
    }
    const headers: Record<string, string> = {
      ...extra,
      authorization: `Bearer ${this.#config.token}`,
      "x-relevo-model": this.#config.model,
      "x-relevo-harness": this.#config.harness,
      "x-relevo-join-sha256": this.#joinSha256,
    };
    if (body !== undefined) headers["content-type"] = "application/json";
    return this.#send(method, path, headers, body === undefined ? undefined : JSON.stringify(body));
  }

  /** The desk never redirects: following one would carry the token to wherever it points. */
  async #send(method: string, path: string, headers: Record<string, string>, body?: string): Promise<DeskAnswer | NoAnswer> {
    try {
      const signal = AbortSignal.timeout(this.#timeoutMs);
      const res = await this.#fetch(`${this.#config.deskUrl}${path}`, {
        method,
        headers,
        signal,
        redirect: "error",
        ...(body === undefined ? {} : { body }),
      });
      const bytes = Buffer.from(await res.arrayBuffer());
      const text = this.#redact(bytes.toString("utf8"));
      const json = (res.headers.get("content-type") ?? "").startsWith("application/json") ? parseJson(text) : undefined;
      const bodySha256 = createHash("sha256").update(bytes).digest("hex");
      const retryAfterS = retryAfter(res.headers.get("retry-after"), this.#now());
      return { status: res.status, text, json, retryAfterS, bodySha256, headers: res.headers };
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      return { failed: this.#redact(`the desk could not be reached: ${why}`) };
    }
  }

  /** Everything a tool shows comes through here or is the tool's own text: the token never leaves. */
  #redact(text: string): string {
    return text.replaceAll(this.#config.token, "[desk token]");
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** The longest wait shown, as the contract's `retry_after_s` caps it: one day. */
export const MAX_RETRY_AFTER_S = 86_400;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** RFC 9110 §5.6.7 IMF-fixdate, the HTTP-date a sender must use: `Sun, 06 Nov 1994 08:49:37 GMT`. */
const HTTP_DATE_RE = /^([A-Z][a-z]{2}), (\d{2}) ([A-Z][a-z]{2}) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT$/;

/**
 * An IMF-fixdate in ms since the epoch, read field by field and not through `Date.parse`, which maps
 * years 0-99 to 1900-1999 or 2000-2049 and rolls 31 Feb over to March. The year is read as written
 * (0031 is year 31, long past); a date that is not on the calendar, or whose day name is not that
 * date's, is null.
 */
function httpDateMs(header: string): number | null {
  const f = HTTP_DATE_RE.exec(header);
  if (f === null) return null;
  const [day, month] = [DAYS.indexOf(f[1] ?? ""), MONTHS.indexOf(f[3] ?? "")];
  const [date, year, hours, minutes, seconds] = [f[2], f[4], f[5], f[6], f[7]].map(Number) as number[];
  const at = new Date(0);
  at.setUTCFullYear(year ?? 0, month, date);
  at.setUTCHours(hours ?? 0, minutes, seconds, 0);
  const same =
    at.getUTCFullYear() === year && at.getUTCMonth() === month && at.getUTCDate() === date &&
    at.getUTCHours() === hours && at.getUTCMinutes() === minutes && at.getUTCSeconds() === seconds;
  return same && at.getUTCDay() === day ? at.getTime() : null;
}

/**
 * `Retry-After` in seconds, 0 to one day: delta-seconds, or an HTTP-date read against `nowMs` (RFC
 * 9110 §10.2.3); a date in the past is 0. Anything else is null, so nothing but that number ever
 * reaches a tool's text.
 */
export function retryAfter(header: string | null, nowMs: number): number | null {
  if (header === null) return null;
  let seconds: number;
  if (/^\d{1,12}$/.test(header)) seconds = Number(header);
  else {
    const ms = httpDateMs(header);
    if (ms === null) return null;
    seconds = Math.ceil((ms - nowMs) / 1000);
  }
  return Math.min(Math.max(seconds, 0), MAX_RETRY_AFTER_S);
}
