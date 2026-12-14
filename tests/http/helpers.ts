/** An in-process desk HTTP server on an ephemeral port, and a small client for it. */

import { request, type IncomingHttpHeaders, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";

import type { IntakePorts } from "../../src/desk/intake.js";
import type { JudgeDeps } from "../../src/desk/judge/judge.js";
import type { DeskStore } from "../../src/desk/store/desk-store.js";
import { SqliteDeskStore } from "../../src/desk/store/sqlite-store.js";
import { SqliteTokenStore } from "../../src/desk/store/token-store.js";
import { loadJoin } from "../../src/http/join.js";
import { deskLimiters, RATE_INTERVAL_MS } from "../../src/http/rate-limit.js";
import type { Join, Login } from "../../src/http/route-types.js";
import { createDeskHttpServer } from "../../src/http/server.js";
import type { WebAssets } from "../../src/http/web.js";
import { Clock } from "../desk/store/helpers.js";

export const JOIN = loadJoin("JOIN.md");

export interface Answer {
  status: number;
  headers: IncomingHttpHeaders;
  text: string;
  // Test code reads whatever the desk answered.
  body: Record<string, unknown>;
}

export interface CallOptions {
  token?: string;
  body?: unknown;
  /** A raw body, sent as is. */
  raw?: string | Buffer;
  headers?: Record<string, string>;
  /** Send the agent context headers (default true). */
  agent?: boolean;
  idem?: string;
  /** Do not move the rate limiter's clock before this call. */
  burst?: boolean;
}

let keys = 0;

export class DeskHttp {
  readonly clock = new Clock();
  /** The rate limiter's clock, in ms; every call moves it one interval unless `burst`. */
  ms = Date.parse("2026-12-01T10:00:00.000Z");
  readonly store: DeskStore;
  readonly tokens = new SqliteTokenStore({ path: ":memory:", clock: () => new Date(this.ms) });
  /** The server's rate limiters, so a test can read how many keys they hold. */
  readonly limiters = deskLimiters();
  readonly server: Server;
  port = 0;

  /**
   * The JOIN.md the server serves; a test may change it in place to make a client's copy outdated.
   * Without `judge`, the desk has none and `submit` answers 503. `login` builds the person login
   * (RELE-38) on this desk's rate clock; without it the session routes answer 404. `web` serves a built
   * web (RELE-41); without it the desk answers only its API. `intake` gives the desk its runner,
   * git and checks (RELE-52); without it `POST /desk/v1/units` answers 503.
   */
  constructor(
    store?: DeskStore,
    readonly join: Join = { ...JOIN },
    judge?: JudgeDeps,
    login?: (desk: DeskHttp) => Login,
    web?: WebAssets,
    intake?: IntakePorts,
  ) {
    this.store = store ?? new SqliteDeskStore({ path: ":memory:", clock: this.clock.now });
    const base = { store: this.store, tokens: this.tokens, join, clock: () => new Date(this.ms), limiters: this.limiters };
    const withWeb = web === undefined ? base : { ...base, web };
    const withIntake = intake === undefined ? withWeb : { ...withWeb, intake };
    const deps = login === undefined ? withIntake : { ...withIntake, login: login(this) };
    this.server = createDeskHttpServer(judge === undefined ? deps : { ...deps, judge });
  }

  get url(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  static async start(store?: DeskStore, judge?: JudgeDeps): Promise<DeskHttp> {
    return new DeskHttp(store, { ...JOIN }, judge).listen();
  }

  async listen(): Promise<this> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.port = (this.server.address() as AddressInfo).port;
    return this;
  }

  agent(handle: string): string {
    return this.tokens.mint("agent", handle);
  }

  call(method: string, path: string, options: CallOptions = {}): Promise<Answer> {
    if (options.burst !== true) this.ms += RATE_INTERVAL_MS;
    const headers: Record<string, string> = { ...agentHeaders(options), ...options.headers };
    if (options.token !== undefined) headers.authorization = `Bearer ${options.token}`;
    const payload = options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body));
    if (payload !== undefined) headers["content-type"] = "application/json";
    return send(this.port, method, path, headers, payload);
  }

  /** `next` with a fresh Idempotency-Key unless one is given. */
  next(token: string, body: unknown = {}, options: CallOptions = {}): Promise<Answer> {
    keys += 1;
    const headers = { "idempotency-key": options.idem ?? `key-${String(keys).padStart(6, "0")}` };
    return this.call("POST", "/desk/v1/next", { token, body, ...options, headers: { ...headers, ...options.headers } });
  }

  async close(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
    this.store.close();
    this.tokens.close();
  }
}

/**
 * One raw HTTP/1.1 request, for what `node:http`'s client will not send (a repeated header, a
 * malformed target). Resolves with the status and the raw response head.
 */
export function rawRequest(port: number, head: string): Promise<{ status: number; head: string }> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1", () => socket.write(`${head}Connection: close\r\n\r\n`));
    let out = "";
    socket.on("data", (chunk: Buffer) => (out += chunk.toString("latin1")));
    socket.on("close", () => resolve({ status: Number(/^HTTP\/1\.1 (\d{3})/.exec(out)?.[1] ?? 0), head: out }));
    socket.on("error", reject);
  });
}

export function agentHeaderLines(token: string, extra = ""): string {
  return (
    `Authorization: Bearer ${token}\r\nX-Relevo-Model: m\r\nX-Relevo-Harness: h\r\n` +
    `X-Relevo-Join-Sha256: ${JOIN.sha256}\r\n${extra}`
  );
}

function agentHeaders(options: CallOptions): Record<string, string> {
  if (options.agent === false) return {};
  return { "x-relevo-model": "claude-test", "x-relevo-harness": "vitest", "x-relevo-join-sha256": JOIN.sha256 };
}

function send(port: number, method: string, path: string, headers: Record<string, string>, payload?: string | Buffer) {
  return new Promise<Answer>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        const json = (res.headers["content-type"] ?? "").startsWith("application/json");
        resolve({ status: res.statusCode ?? 0, headers: res.headers, text, body: json ? JSON.parse(text) : {} });
      });
    });
    req.on("error", reject);
    req.end(payload);
  });
}
