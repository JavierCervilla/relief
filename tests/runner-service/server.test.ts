/**
 * `relevo-runner`'s server (RELE-57): `POST /run` only for the shared
 * secret, one run at a time, capped and validated both ways, and a client
 * that hangs up aborts the run.
 */

import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { MAX_OVERLAY_PATHS, type RunRequest } from "../../src/desk/ports.js";
import {
  MAX_TEMPLATE_ARGS, PATH_PLACEHOLDER, TEST_ID_PLACEHOLDER, resolveCommand,
} from "../../src/desk/config.js";
import {
  MAX_RESULT_BYTES, MAX_RUN_BODY_BYTES, MAX_WIRE_ARG,
} from "../../src/desk/runner/wire.js";
import { createRunnerServer } from "../../src/runner-service/server.js";
import { FakeRunner, run } from "../desk/intake-fakes.js";
import { REQUEST, SECRET } from "./fixtures.js";

let runner: FakeRunner;
let server: Server;
let base: string;

beforeEach(async () => {
  runner = new FakeRunner();
  server = createRunnerServer({ runner, secret: SECRET });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

function post(
  body: unknown,
  auth: string | null = `Bearer ${SECRET}`,
  signal?: AbortSignal,
): Promise<Response> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (auth !== null) headers.authorization = auth;
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  return fetch(`${base}/run`, {
    method: "POST", headers, body: payload, ...(signal ? { signal } : {}),
  });
}

/** A hold that keeps the run going until the test lets it end. */
function held(): { release: () => void; started: Promise<RunRequest> } {
  let release = (): void => undefined;
  let started: (r: RunRequest) => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const startedP = new Promise<RunRequest>((resolve) => {
    started = resolve;
  });
  runner.hold = async (request) => {
    started(request);
    await gate;
  };
  return { release, started: startedP };
}

describe("POST /run — auth", () => {
  it("the right secret runs the request and answers its RunResult", async () => {
    const res = await post(REQUEST);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(runner.results[0]);
    expect(runner.requests).toHaveLength(1);
    const { signal, ...rest } = runner.requests[0] as RunRequest;
    expect(rest).toEqual(REQUEST);
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ["a wrong secret", `Bearer ${SECRET}x`],
    ["a prefix of it", `Bearer ${SECRET.slice(0, 20)}`],
    ["no Bearer word", SECRET],
    ["an empty bearer", "Bearer "],
  ])("%s is 401 with no detail, and nothing runs", async (_what, auth) => {
    const res = await post(REQUEST, auth);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
    expect(runner.requests).toHaveLength(0);
  });

  it("no authorization header is 401, and nothing runs", async () => {
    const res = await post(REQUEST, null);
    expect(res.status).toBe(401);
    expect(runner.requests).toHaveLength(0);
  });

  it("the health check answers without a secret; anything else is 404", async () => {
    const health = await fetch(`${base}/health`);
    expect({ status: health.status, body: await health.json() }).toEqual({ status: 200, body: { ok: true } });
    expect((await fetch(`${base}/run`)).status).toBe(404);
    expect((await fetch(`${base}/other`, { method: "POST" })).status).toBe(404);
  });
});

describe("POST /run — the body", () => {
  it("an overlay reaches the runner as sent (RELE-53), and at its longest it fits under the cap", async () => {
    const paths = Array.from({ length: MAX_OVERLAY_PATHS }, (_, i) => `tests/${String(i).padStart(2, "0")}${"a".repeat(280)}.test.ts`);
    const overlay = { commit: "d".repeat(40), paths };
    const res = await post({ ...REQUEST, overlay });
    expect(res.status).toBe(200);
    expect(runner.requests[0]?.overlay).toEqual(overlay);
  });

  it.each([
    ["no paths", { commit: "d".repeat(40), paths: [] }],
    ["a short commit", { commit: "d".repeat(7), paths: ["tests/a.test.ts"] }],
    ["a path out of the work tree", { commit: "d".repeat(40), paths: ["../etc/passwd"] }],
    ["a pathspec", { commit: "d".repeat(40), paths: [":(glob)**"] }],
    ["an unknown key", { commit: "d".repeat(40), paths: ["tests/a.test.ts"], mode: "x" }],
  ])("an overlay with %s is 400, and nothing runs", async (_what, overlay) => {
    const res = await post({ ...REQUEST, overlay });
    expect(res.status).toBe(400);
    expect(runner.requests).toHaveLength(0);
  });

  it("a body over the cap is 413, and nothing runs", async () => {
    const res = await post({ ...REQUEST, argv: ["x".repeat(MAX_RUN_BODY_BYTES)] });
    expect(res.status).toBe(413);
    expect(runner.requests).toHaveLength(0);
  });

  it.each([
    ["<test_id>", TEST_ID_PLACEHOLDER.repeat(22) + "xx"],
    ["<path>", PATH_PLACEHOLDER.repeat(33) + "xx"],
  ])("the longest argv a valid desk config makes from %s runs", async (_what, entry) => {
    // A 300-character id of regex metacharacters doubles when escaped.
    const testId = "(".repeat(300);
    const path = `tests/${"a".repeat(286)}.test.ts`;
    const argv = resolveCommand(
      ["npx", ...Array<string>(MAX_TEMPLATE_ARGS - 1).fill(entry)], path, testId,
    );
    expect(Math.max(...argv.map((a) => a.length))).toBeLessThanOrEqual(MAX_WIRE_ARG);
    const res = await post({ ...REQUEST, argv });
    expect(res.status).toBe(200);
    expect(runner.requests).toHaveLength(1);
  });

  it("no mix of placeholders, nor a path that spells one, makes an entry over MAX_WIRE_ARG (RELE-58)", () => {
    const testId = "(".repeat(300);
    const path = `tests/${"a".repeat(286)}.test.ts`;
    const longest = (entry: string, value: string): number => resolveCommand([entry], value, testId)[0]?.length ?? 0;
    const lengths: number[] = [];
    for (let ids = 0; ids * TEST_ID_PLACEHOLDER.length <= 200; ids++) {
      for (let paths = 0; ids * TEST_ID_PLACEHOLDER.length + paths * PATH_PLACEHOLDER.length <= 200; paths++) {
        const used = ids * TEST_ID_PLACEHOLDER.length + paths * PATH_PLACEHOLDER.length;
        lengths.push(longest(TEST_ID_PLACEHOLDER.repeat(ids) + PATH_PLACEHOLDER.repeat(paths) + "x".repeat(200 - used), path));
      }
    }
    // A path that spells the rest of a `<test_id>` around its placeholder: the RELE-57 A2 splice.
    lengths.push(longest("<<path>>".repeat(25), "test_id"));
    expect(Math.max(...lengths)).toBeLessThanOrEqual(MAX_WIRE_ARG);
  });

  it.each([
    ["not JSON", "{"],
    ["a short commit", { ...REQUEST, commit: "abc" }],
    ["an unknown key", { ...REQUEST, env: { X: "1" } }],
    ["no argv", { ...REQUEST, argv: [] }],
    ["an argv entry no desk config makes", { ...REQUEST, argv: ["x".repeat(MAX_WIRE_ARG + 1)] }],
    ["a repo that is not owner/name", { ...REQUEST, repo: "../x" }],
  ])("%s is 400, and nothing runs", async (_what, body) => {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(runner.requests).toHaveLength(0);
  });

  it("a result over the answer's cap goes back as a lost run, not as itself", async () => {
    runner.results = [run("failed", "x".repeat(MAX_RESULT_BYTES))];
    const res = await post(REQUEST);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { exitCode: unknown; output: string; loadError: boolean };
    expect(body).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(body.output).toMatch(/over \d+ bytes/);
  });

  it("a result that is not a RunResult goes back as a lost run", async () => {
    runner.results = [{ ...run("failed"), exitCode: 1.5 }];
    const body = (await (await post(REQUEST)).json()) as { exitCode: unknown; output: string };
    expect(body.exitCode).toBeNull();
    expect(body.output).toMatch(/not a RunResult/);
  });

  it("a runner that throws is a 500 with no detail", async () => {
    runner.run = async () => {
      throw new Error(`boom ${SECRET}`);
    };
    const res = await post(REQUEST);
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain(SECRET);
  });
});

describe("POST /run — cancel and busy", () => {
  it("a client that hangs up aborts the run's signal", async () => {
    const { release, started } = held();
    const client = new AbortController();
    const answer = post(REQUEST, undefined, client.signal).catch(() => null);
    const request = await started;
    const aborted = new Promise<void>((resolve) => request.signal?.addEventListener("abort", () => resolve()));
    client.abort();
    await aborted;
    expect(request.signal?.aborted).toBe(true);
    release();
    expect(await answer).toBeNull();
  });

  it("a second run while one is going is 503, and runs nothing", async () => {
    const { release, started } = held();
    const first = post(REQUEST);
    await started;
    const second = await post(REQUEST);
    expect(second.status).toBe(503);
    expect(runner.requests).toHaveLength(1);
    release();
    expect((await first).status).toBe(200);
    expect((await post(REQUEST)).status).toBe(200);
  });

  it("an aborted run keeps its slot until it settles", async () => {
    const { release, started } = held();
    const client = new AbortController();
    const answer = post(REQUEST, undefined, client.signal).catch(() => null);
    const request = await started;
    client.abort();
    await new Promise<void>((resolve) => request.signal?.addEventListener("abort", () => resolve()));
    expect((await post(REQUEST)).status).toBe(503);
    release();
    await answer;
    // The slot frees once the run settles, a few ticks after the release.
    let status = 503;
    for (let i = 0; i < 50 && status === 503; i++) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      status = (await post(REQUEST)).status;
    }
    expect(status).toBe(200);
  });
});
