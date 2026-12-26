/**
 * Red test of a Relevo desk unit: what a finished job of the judge left lives only in memory, and every
 * merge redeploys the desk, so a submission in the judge runs its red test and its repros again. The
 * store that `RunnerJudgeRuns` takes as its third argument keeps them.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { loadDeskConfig, type DeskConfig } from "../../../src/desk/config.js";
import { RunnerJudgeRuns, type Evidence, type ReproRunsRequest } from "../../../src/desk/judge/runs.js";
import type { RunnerPort, RunRequest, RunResult } from "../../../src/desk/ports.js";
import { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { redOf, unitFixture } from "../store/helpers.js";

const HEAD = "a".repeat(40);
const config = loadDeskConfig("desk.config.json");
const unit = unitFixture(1);
const { path, test_id: testId, cmd } = redOf(unit);
const REPROS: ReproRunsRequest = {
  repo: unit.repo, command: cmd, repro_commit: "d".repeat(40), base_sha: "e".repeat(40),
  repros: [{ path, test_id: testId, class: "A5", claim: "it breaks" }] as unknown as ReproRunsRequest["repros"], files: [path],
};

let dir: string;
let asked: RunRequest[];
let store: SqliteDeskStore;
const file = (): string => join(dir, "desk.db");
const open = (): SqliteDeskStore => new SqliteDeskStore({ path: file(), clock: () => new Date("2026-12-26T10:00:00Z") });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "relevo-runs-"));
  asked = [];
  store = open();
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const titles = testId.split(" > ");
const passed: RunResult = {
  exitCode: 0, output: "", root: "/work", loadError: false,
  cases: [{ file: path, ancestorTitles: titles.slice(0, -1), title: titles.at(-1) ?? "", status: "passed" }],
};
const runner = (answer: Partial<RunResult> = {}): RunnerPort => ({
  run: async (request) => (asked.push(request), { ...passed, ...answer }),
});

/** A desk that has just started on the same store file. */
function restarted(answer?: Partial<RunResult>, own: DeskConfig = config): RunnerJudgeRuns {
  store.close();
  store = open();
  return new (RunnerJudgeRuns as new (...args: unknown[]) => RunnerJudgeRuns)(runner(answer), own, store);
}

async function settled<T>(ask: () => Promise<Evidence<T>>): Promise<Evidence<T>> {
  for (let i = 0; i < 5000; i++) {
    const evidence = await ask();
    if (evidence !== "running") return evidence;
    await new Promise((done) => setTimeout(done, i < 100 ? 0 : 1));
  }
  throw new Error("the job never finished");
}

describe("the judge's runs after a restart", () => {
  it("are read from the store, and only those that ended and would run the same are", async () => {
    const before = restarted();
    const red = await settled(() => before.red(unit, HEAD));
    const repros = await settled(() => before.repros(REPROS));
    expect(asked).toHaveLength(9);

    const after = restarted();
    expect(await after.red(unit, HEAD)).toEqual(red);
    expect(await after.repros(REPROS)).toEqual(repros);
    expect(asked).toHaveLength(9);

    // Another head, and the same one under another command of desk.config.json, are other runs.
    expect(await after.red(unit, "b".repeat(40))).toBe("running");
    const edited = { ...config, commands: { ...config.commands, [cmd]: [...(config.commands[cmd] ?? []), "--bail=1"] } };
    expect(await restarted({}, edited).red(unit, HEAD)).toBe("running");

    // A run the runner lost says nothing: after a restart it runs again.
    const lost = restarted({ exitCode: null });
    expect(await settled(() => lost.red(unit, "c".repeat(40)))).toHaveProperty("lost");
    expect(await restarted().red(unit, "c".repeat(40))).toBe("running");
  });

  it("run again when what the store kept is not a valid report", async () => {
    const before = restarted();
    await settled(() => before.red(unit, HEAD));
    const raw = new DatabaseSync(file());
    const tables = raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>;
    for (const { name } of tables) {
      const columns = raw.prepare(`SELECT name FROM pragma_table_info('${name}')`).all() as Array<{ name: string }>;
      if (columns.some((c) => c.name === "report")) raw.exec(`UPDATE ${name} SET report = '{"schema":"other"}'`);
    }
    raw.close();
    expect(await restarted().red(unit, HEAD)).toBe("running");
  });
});
