/**
 * Adversarial pass on RELE-57, round 2 (diff ff07e3e..803bc3d). The promise (README, «relevo-runner»):
 * each `argv` entry fits «la más larga que puede salir de un `desk.config.json` válido con la ruta y
 * el caso ya puestos (13 246 caracteres)», and `MAX_WIRE_ARG` is «the longest argv entry
 * `resolveCommand` can produce from a valid desk config».
 *
 * H2 (A2, boundary): `resolveCommand` fills `<path>` first and then scans the result for
 * `<test_id>`, so a path can complete a `<test_id>` placeholder the template never wrote. The
 * template entry `<<path>>` (8 characters) with the valid repo path `test_id` becomes `<test_id>`,
 * which then receives the anchored, escaped id (602 characters). 25 copies fit the 200-character
 * template entry and give 15 050 characters, over MAX_WIRE_ARG (13 246, derived assuming 9 template
 * characters per id). The runner service answers 400 and nothing runs: a lost run (`runner_error`).
 *
 * Triage: ENDURECIMIENTO. Both the template (`<<path>>`) and the red test path (`test_id`) have to
 * be written on purpose; the failure is closed (400, nothing runs, `runner_error` is the runner's
 * fault, never a verdict on the agent). It is a fix-forward: the `it.fails` turns red once fixed.
 *
 * Fixed in RELE-58: `resolveCommand` fills both placeholders in one pass, so a path is never read
 * as part of a placeholder. H2 passes and stays as a permanent gate (ratchet).
 */

import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DeskConfigSchema, resolveCommand } from "../../../../src/desk/config.js";
import { MAX_WIRE_ARG } from "../../../../src/desk/runner/wire.js";
import { ProposalRequestSchema } from "../../../../src/desk/protocol.js";
import { createRunnerServer } from "../../../../src/runner-service/server.js";
import { FakeRunner } from "../../../desk/intake-fakes.js";
import { REQUEST, SECRET } from "../../../runner-service/fixtures.js";

const SPLICE = "<<path>>".repeat(25);
const PATH = "test_id";
const TEST_ID = "(".repeat(300);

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

describe("H2 · a path that completes a <test_id> placeholder", () => {
  it("the config, the path and the id are all valid inputs", () => {
    const config = DeskConfigSchema.safeParse({
      repo: "javiercervilla/relief",
      commands: { splice: ["npx", SPLICE] },
      test_globs: [PATH],
      protected_paths: [],
      required_checks: ["Gate"],
      diff_budget_lines: { warmup: 40, solid: 120, hard: 400 },
    });
    expect(config.success).toBe(true);
    const red = ProposalRequestSchema.shape.red_test.safeParse({ path: PATH, test_id: TEST_ID, cmd: "splice" });
    expect(red.success).toBe(true);
  });

  it("the entry resolveCommand makes fits MAX_WIRE_ARG and the service runs it", async () => {
    const argv = resolveCommand(["npx", SPLICE], PATH, TEST_ID);
    // Observed: 15 050 characters against a cap of 13 246.
    expect(Math.max(...argv.map((a) => a.length))).toBeLessThanOrEqual(MAX_WIRE_ARG);
    const res = await fetch(`${base}/run`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` },
      body: JSON.stringify({ ...REQUEST, command: "splice", argv }),
    });
    expect(res.status).toBe(200);
    expect(runner.requests).toHaveLength(1);
  });
});
