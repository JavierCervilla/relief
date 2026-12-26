/**
 * Red test of a Relevo desk unit: the desk's runner has one slot, and the judge asks for its next run
 * the moment one ends, while intake asks again once a second. So the judge always won, and a proposal
 * sent while it worked ran out of its 25 s and got a `503`. Intake's runs go before the judge's next one.
 */

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Unit } from "../../src/desk/unit.js";
import { buildJudge } from "../../src/http/judge-wiring.js";

const HEAD = "a".repeat(40);
const PROPOSED = "b".repeat(40);
const SECRET = "s".repeat(40);
const RUN_MS = 200;
/** Read here and not through the store's helpers: Node's warning about SQLite names a new pid on each run. */
const UNIT = JSON.parse(readFileSync("docs/contracts/examples/Unit.approved.json", "utf8")) as Unit;

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "desk-slot-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A runner service with one slot: each run takes RUN_MS, and a request meanwhile is `503 busy`. */
function oneSlot(): { ran: string[]; fetch: typeof fetch } {
  const ran: string[] = [];
  let busy = false;
  const answer = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status });
  const call = async (_url: unknown, init: RequestInit): Promise<Response> => {
    if (busy) return answer(503, { error: "busy" });
    busy = true;
    const { commit } = JSON.parse(String(init.body)) as { commit: string };
    ran.push(commit === HEAD ? "judge" : "intake");
    await wait(RUN_MS);
    busy = false;
    return answer(200, { exitCode: 0, output: "", root: "/work", loadError: false, cases: [] });
  };
  return { ran, fetch: call as unknown as typeof fetch };
}

describe("the runner's one slot", () => {
  it("goes to intake before the judge's next run, and back to the judge after it", async () => {
    const service = oneSlot();
    const wiring = {
      github: { token: "github_pat_0123456789abcdefghij_ABCDEFGHIJ" }, runner: { url: "http://relevo-runner:8788", secret: SECRET },
      cloneDir: dir, deskConfigPath: resolve("desk.config.json"),
    };
    const built = buildJudge(wiring, service.fetch);
    if (!built.ok || built.value.judge.runs === undefined) throw new Error("expected the ports");
    const { judge, intake } = built.value;

    expect(await judge.runs.red(UNIT, HEAD)).toBe("running");
    while (service.ran.length === 0) await wait(1);
    for (let i = 0; i < 3; i++) {
      const run = await intake.runner.run({ repo: UNIT.repo, commit: PROPOSED, command: "vitest-one", argv: ["true"] });
      expect(run.exitCode).toBe(0);
    }
    for (let i = 0; i < 1000 && (await judge.runs.red(UNIT, HEAD)) === "running"; i++) await wait(10);

    // First, the same on every run however slow it is.
    expect(service.ran[1]).toBe("intake");
    expect(service.ran).toEqual(["judge", "intake", "intake", "intake", "judge", "judge"]);
  }, 15_000);
});
