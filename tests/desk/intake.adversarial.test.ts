/**
 * Adversarial pass on RELE-7 (proposal intake). Each case asserts the behaviour the promise
 * requires; each was red (`it.fails`) against be63249 and turned into a plain `it` when its hole
 * closed (round 4), staying as a permanent gate. No real vitest is spawned;
 * the vitest report below has the shape vitest 5.1.2 printed for the same two files (names are the
 * absolute paths of the checkout).
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { ExecGitPort } from "../../src/desk/git-port.js";
import { intake, type IntakeResult } from "../../src/desk/intake.js";
import type { RunResult } from "../../src/desk/ports.js";
import { parseVitestJson } from "../../src/desk/vitest-report.js";
import { added, proposal, run, world, type World } from "./intake-fakes.js";
import { redOf } from "./store/helpers.js";

let w: World;
beforeEach(() => {
  w = world();
});
afterEach(() => w.store.close());

const reasonOf = (result: IntakeResult): string => (result.accepted ? "accepted" : result.reason);

const ROOT = "/tmp/run-1";
const SHOWN = "tests/desk/shown.test.ts";
const HIDDEN = "tests/desk/shown.test.ts.more.test.ts";

/** A proposal whose red test is SHOWN, with test id «case». */
const shownProposal = (): Record<string, unknown> => {
  const base = proposal();
  return { ...base, red_test: { ...(base.red_test as Record<string, unknown>), path: SHOWN, test_id: "case" } };
};

describe("A6 · the red case may live in another file than red_test.path", () => {
  it("a failed case from a file whose path merely contains red_test.path is not red evidence", async () => {
    // `vitest run <path>` filters files by substring: both files run. The shown file skips «case»;
    // the other one, also added by unit_commit and matching test_globs, fails it.
    const report = {
      testResults: [
        { name: `${ROOT}/${SHOWN}`, status: "passed", message: "", assertionResults: [
          { ancestorTitles: [], title: "case", status: "skipped" },
        ] },
        { name: `${ROOT}/${HIDDEN}`, status: "failed", message: "", assertionResults: [
          { ancestorTitles: [], title: "case", status: "failed" },
        ] },
      ],
    };
    const output = `FAIL ${HIDDEN} > case\nAssertionError: expected 'evil' to be 'shown'`;
    const result: RunResult = { exitCode: 1, output, root: ROOT, ...parseVitestJson(report, ROOT) };
    w.git.diff = [added(SHOWN), added(HIDDEN)];
    w.runner.results = [result];
    const outcome = await intake(shownProposal(), w);
    expect(reasonOf(outcome)).not.toBe("accepted");
  });
});

describe("A6 · normalization erases the values a failure compares", () => {
  const routeFailure = (got: string): RunResult =>
    run("failed", `AssertionError: expected '${got}' to be '/units'`, { root: ROOT });

  it("three runs failing on three different routes are not a stable failure", async () => {
    w.runner.results = [
      routeFailure("/units/U-relief-0001"),
      routeFailure("/admin/purge"),
      routeFailure("/units/U-relief-0003"),
    ];
    expect(reasonOf(await intake(proposal(), w))).toBe("failure_unstable");
  });

  it("the excerpt the human approves shows the values the test compared", async () => {
    w.runner.results = [routeFailure("/units/U-relief-0001")];
    const outcome = await intake(proposal(), w);
    if (!outcome.accepted) throw new Error(`rejected: ${outcome.reason}`);
    expect(redOf(outcome.unit).failure_excerpt).toContain("'/units/U-relief-0001'");
  });
});

describe("A5 · git's binary heuristic only reads the first 8000 bytes", () => {
  const dir = mkdtempSync(join(tmpdir(), "desk-adv-"));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const git = (...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], {
      cwd: dir,
      env,
      encoding: "utf8",
    }).trim();
  const sha: Record<string, string> = {};

  beforeAll(() => {
    git("init", "-q", "-b", "main");
    git("commit", "-q", "--allow-empty", "-m", "base");
    sha.base = git("rev-parse", "HEAD");
    mkdirSync(join(dir, "tests"), { recursive: true });
    // A NUL-bearing, non-UTF-8 payload after 9000 bytes of comment: binary content in a test file.
    const payload = Buffer.from([0x00, 0x01, 0x02, 0xff, 0xfe, 0x00]);
    writeFileSync(join(dir, "tests/late.test.ts"), Buffer.concat([Buffer.from(`//${"x".repeat(9000)}`), payload]));
    git("add", "-A");
    git("commit", "-q", "-m", "unit");
    sha.head = git("rev-parse", "HEAD");
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("a test file with NUL bytes past byte 8000 is reported binary", async () => {
    const changes = await new ExecGitPort(dir).changes(sha.base ?? "", sha.head ?? "");
    if ("error" in changes) throw new Error("too_large");
    expect(changes.find((c) => c.path === "tests/late.test.ts")?.binary).toBe(true);
  });
});
