/**
 * `HttpRunner` (RELE-57): the desk's RunnerPort over the runner service.
 * Its signal aborts the fetch; no answer, a status that is not 2xx, a
 * malformed or oversized answer are a lost run (the runner's fault), and
 * the secret never shows in a result.
 */

import { describe, expect, it } from "vitest";

import type { RunRequest } from "../../../src/desk/ports.js";
import { HttpRunner, RUNNER_CALL_MS } from "../../../src/desk/runner/http-runner.js";
import { MAX_RESULT_BYTES } from "../../../src/desk/runner/wire.js";
import { RED_PATH, run, UNIT_COMMIT } from "../intake-fakes.js";

const SECRET = "s3cret-runner-0123456789-abcdefghij";
const URL_BASE = "http://runner.internal:8788";

const request = (signal?: AbortSignal): RunRequest => ({
  repo: "javiercervilla/relief",
  commit: UNIT_COMMIT,
  command: "vitest",
  argv: ["npx", "vitest", "run", RED_PATH],
  ...(signal ? { signal } : {}),
});

interface Seen { url: string; init: RequestInit }

function runnerWith(answer: (seen: Seen) => Promise<Response>): { runner: HttpRunner; seen: Seen[] } {
  const seen: Seen[] = [];
  const fake = (async (url: URL | string, init: RequestInit) => {
    const call = { url: String(url), init };
    seen.push(call);
    return answer(call);
  }) as typeof fetch;
  return { runner: new HttpRunner({ url: URL_BASE, secret: SECRET, fetch: fake }), seen };
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A finite body of `size` bytes, sent in chunks with no content-length. */
function streamOf(size: number): Response {
  const chunk = new Uint8Array(1024 * 1024).fill(32);
  let left = size;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (left <= 0) return controller.close();
      const n = Math.min(left, chunk.length);
      left -= n;
      controller.enqueue(chunk.subarray(0, n));
    },
  });
  return new Response(body, { status: 200 });
}

function expectLost(result: { exitCode: number | null; loadError: boolean; output: string }, why: RegExp): void {
  expect({ exitCode: result.exitCode, loadError: result.loadError }).toEqual({ exitCode: null, loadError: true });
  expect(result.output).toMatch(why);
  expect(result.output).not.toContain(SECRET);
}

describe("HttpRunner — the call", () => {
  it("posts the request without its signal, with the secret as bearer, and returns the answer", async () => {
    const answer = run("failed", "out", { root: "/work", retained: ["kept"] });
    const { runner, seen } = runnerWith(async () => json(answer));
    expect(await runner.run(request(new AbortController().signal))).toEqual(answer);
    const [call] = seen;
    expect(call?.url).toBe(`${URL_BASE}/run`);
    expect(call?.init.method).toBe("POST");
    expect(call?.init.redirect).toBe("manual");
    expect((call?.init.headers as Record<string, string>).authorization).toBe(`Bearer ${SECRET}`);
    expect(JSON.parse(String(call?.init.body))).toEqual({
      repo: "javiercervilla/relief", commit: UNIT_COMMIT, command: "vitest", argv: ["npx", "vitest", "run", RED_PATH],
    });
  });

  it("posts the request's overlay too (RELE-53)", async () => {
    const { runner, seen } = runnerWith(async () => json(run("passed")));
    const overlay = { commit: "d".repeat(40), paths: [RED_PATH] };
    await runner.run({ ...request(new AbortController().signal), overlay });
    expect(JSON.parse(String(seen[0]?.init.body))).toMatchObject({ overlay });
  });

  it("an answer with no root or retained stays without them", async () => {
    const answer = run("passed");
    const { runner } = runnerWith(async () => json(answer));
    const result = await runner.run(request());
    expect(result).toEqual(answer);
    expect("root" in result || "retained" in result).toBe(false);
  });
});

describe("HttpRunner — the signal", () => {
  it("aborting the request's signal aborts the fetch, and the run is lost", async () => {
    const caller = new AbortController();
    const { runner, seen } = runnerWith(({ init }) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new Error(`aborted ${SECRET}`)));
        caller.abort();
      }));
    const result = await runner.run(request(caller.signal));
    expect(seen[0]?.init.signal?.aborted).toBe(true);
    expectLost(result, /cancelled/);
  });

  it("an already aborted signal never calls the service", async () => {
    const caller = new AbortController();
    caller.abort();
    const { runner, seen } = runnerWith(async () => json(run("failed")));
    expectLost(await runner.run(request(caller.signal)), /cancelled/);
    expect(seen).toHaveLength(0);
  });

  it("a service that never answers is lost once its own time is spent", async () => {
    const seen: RequestInit[] = [];
    const fake = ((_url: URL, init: RequestInit) => {
      seen.push(init);
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new Error("timeout")));
      });
    }) as unknown as typeof fetch;
    const runner = new HttpRunner({ url: URL_BASE, secret: SECRET, fetch: fake, timeoutMs: 20 });
    expectLost(await runner.run(request()), /no answer within 20 ms/);
    expect(seen[0]?.signal?.aborted).toBe(true);
  });
});

describe("HttpRunner — the service's one slot is taken (RELE-58)", () => {
  const busy = (): Response => json({ error: "busy" }, 503);

  it("503 busy is asked again until the slot frees, and the run is the answer", async () => {
    const answer = run("failed", "out");
    let calls = 0;
    const seen: RequestInit[] = [];
    const fake = (async (_url: URL, init: RequestInit) => {
      seen.push(init);
      calls += 1;
      return calls < 3 ? busy() : json(answer);
    }) as unknown as typeof fetch;
    const runner = new HttpRunner({ url: URL_BASE, secret: SECRET, fetch: fake, busyRetryMs: 5 });
    expect(await runner.run(request(new AbortController().signal))).toEqual(answer);
    expect(seen).toHaveLength(3);
  });

  it("the wait ends with the caller's signal: lost as cancelled, never asked again", async () => {
    const caller = new AbortController();
    const seen: RequestInit[] = [];
    const fake = (async (_url: URL, init: RequestInit) => {
      seen.push(init);
      setTimeout(() => caller.abort(), 5);
      return busy();
    }) as unknown as typeof fetch;
    const runner = new HttpRunner({ url: URL_BASE, secret: SECRET, fetch: fake, busyRetryMs: 60_000 });
    expectLost(await runner.run(request(caller.signal)), /cancelled/);
    expect(seen).toHaveLength(1);
  });

  it("the wait ends with the call's own time: lost as no answer", async () => {
    const fake = (async () => busy()) as unknown as typeof fetch;
    const runner = new HttpRunner({ url: URL_BASE, secret: SECRET, fetch: fake, timeoutMs: 30, busyRetryMs: 5 });
    expectLost(await runner.run(request()), /no answer within 30 ms/);
  });

  it.each([
    ["another error", json({ error: "internal_error" }, 503)],
    ["a body that is not JSON", new Response("busy", { status: 503 })],
    ["a busy body over the cap", new Response(JSON.stringify({ error: "busy", pad: "x".repeat(2048) }), { status: 503 })],
  ])("a 503 that is not the service's busy (%s) is lost at once", async (_what, response) => {
    let calls = 0;
    const fake = (async () => {
      calls += 1;
      return response;
    }) as unknown as typeof fetch;
    const runner = new HttpRunner({ url: URL_BASE, secret: SECRET, fetch: fake, busyRetryMs: 5 });
    expectLost(await runner.run(request()), /HTTP 503/);
    expect(calls).toBe(1);
  });
});

describe("HttpRunner — its backstop is the limit that ends a call (RELE-58)", () => {
  it("sits under undici's 300 s headers timeout, so Node's fetch never cuts first", () => {
    expect(RUNNER_CALL_MS).toBeLessThan(300_000);
    expect(RUNNER_CALL_MS).toBeGreaterThan(60_000);
  });
});

describe("HttpRunner — a failed answer is the runner's fault", () => {
  it("a network error is lost, and its text (even with the secret) is not echoed", async () => {
    const { runner } = runnerWith(async () => {
      throw new TypeError(`fetch failed: Bearer ${SECRET}`);
    });
    expectLost(await runner.run(request()), /could not reach it/);
  });

  it.each([500, 502, 503, 401, 404, 302])("HTTP %i is lost", async (status) => {
    const { runner } = runnerWith(async () => json({ exitCode: 0, output: "", loadError: false, cases: [] }, status));
    expectLost(await runner.run(request()), new RegExp(`HTTP ${status}`));
  });

  it.each([
    ["not JSON", new Response("{", { status: 200 })],
    ["JSON that is not a RunResult", json({ exitCode: "0", output: "", loadError: false, cases: [] })],
    ["a RunResult with an unknown key", json({ ...run("passed"), verdict: "ACCEPTED" })],
  ])("%s is lost", async (_what, response) => {
    const { runner } = runnerWith(async () => response);
    expectLost(await runner.run(request()), /not JSON|not a RunResult/);
  });

  it("an answer over the cap is lost, read no further than the cap", async () => {
    const { runner } = runnerWith(async () => streamOf(MAX_RESULT_BYTES + 1));
    expectLost(await runner.run(request()), /over \d+ bytes/);
  });

  it("an answer that says it is over the cap is lost before it is read", async () => {
    const big = new Response("{}", { status: 200, headers: { "content-length": String(MAX_RESULT_BYTES + 1) } });
    const { runner } = runnerWith(async () => big);
    expectLost(await runner.run(request()), /over \d+ bytes/);
  });
});
