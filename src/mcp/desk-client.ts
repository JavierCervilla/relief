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
}

/** The request never got an answer: the desk is unreachable, or the call was refused before sending. */
export interface NoAnswer {
  failed: string;
}

export const JOIN_PATH = "/desk/v1/join";
/** A tool call waits this long for the desk, then reports it as unreachable. */
export const REQUEST_TIMEOUT_MS = 30_000;

export class DeskClient {
  readonly #config: McpConfig;
  readonly #fetch: typeof fetch;
  /** The sha256 of the JOIN.md read by the last `desk_join` that got it; null until then. */
  #joinSha256: string | null = null;

  constructor(config: McpConfig, fetchImpl: typeof fetch = fetch) {
    this.#config = config;
    this.#fetch = fetchImpl;
  }

  /** `GET /desk/v1/join`. A 200 sets the sha256 the following requests send. */
  async join(): Promise<DeskAnswer | NoAnswer> {
    const answer = await this.#send("GET", JOIN_PATH, { authorization: `Bearer ${this.#config.token}` });
    if (!("failed" in answer) && answer.status === 200) {
      this.#joinSha256 = answer.bodySha256;
    }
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
      const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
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
      return { status: res.status, text, json, retryAfterS: retryAfter(res.headers.get("retry-after")), bodySha256 };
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

function retryAfter(header: string | null): number | null {
  return header !== null && /^\d{1,6}$/.test(header) ? Number(header) : null;
}
