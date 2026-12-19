import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { approvalHash } from "../../src/desk/approval-hash.js";
import { intake, type IntakeResult } from "../../src/desk/intake.js";
import { ProposalResponseSchema } from "../../src/desk/protocol.js";
import { UnitSchema } from "../../src/desk/unit.js";
import type { RunResult } from "../../src/desk/ports.js";
import {
  added,
  BASE,
  DESIGN_PROTECTED_PATHS,
  proposal,
  RED_PATH,
  run,
  TEST_ID,
  UNIT_COMMIT,
  world,
  type World,
} from "./intake-fakes.js";
import { redOf } from "./store/helpers.js";

let w: World;
beforeEach(() => {
  w = world();
});
afterEach(() => w.store.close());

const handleOf = (p: Record<string, unknown>): string => (p.proposed_by as { handle: string }).handle;
const reasonOf = (result: IntakeResult): string => (result.accepted ? "accepted" : result.reason);

describe("intake — a valid proposal becomes a proposed, unapproved unit", () => {
  it("stores U-<repo>-0001 with the frozen acceptance, credit and an unchanged hash", async () => {
    const result = await intake(proposal(), w);
    if (!result.accepted) throw new Error(`rejected: ${result.reason} ${result.detail}`);
    expect(ProposalResponseSchema.parse(result.response)).toEqual({
      id: "U-relief-0001",
      state: "proposed",
      checks: w.config.required_checks,
    });
    const unit = UnitSchema.parse(w.store.unit("U-relief-0001"));
    expect(unit).toMatchObject({ state: "proposed", approval: null, failed_attempts: [], credit_weight: 3 });
    expect(unit.acceptance.diff_budget_lines).toBe(w.config.diff_budget_lines.solid);
    expect(result.approvedHash).toBe(approvalHash(unit));
    expect(redOf(unit).failure_excerpt).toContain("FAIL <root>/tests/desk/lease-expiry.test.ts > expired (12ms)");
    expect(w.runner.requests[0]?.argv).toEqual(["npx", "vitest", "run", RED_PATH, "-t", `^${redOf(unit).test_id}$`]);
  });

  it("protected_paths = defaults ∪ repo extras ∪ test globs ∪ the proposal's, none removable", async () => {
    const result = await intake({ ...proposal(), protected_paths: ["src/secret/**"] }, w);
    if (!result.accepted) throw new Error(result.reason);
    const globs = result.unit.protected_paths;
    for (const glob of [...DESIGN_PROTECTED_PATHS, ...w.config.protected_paths, ...w.config.test_globs, "src/secret/**"]) {
      expect(globs).toContain(glob);
    }
  });

  it("ids are correlative per repo, and handles are stored in lower case", async () => {
    await intake(proposal(), w);
    const second = await intake({ ...proposal(), proposed_by: { handle: "Intake-Bot", model: "m", harness: "h" } }, w);
    if (!second.accepted) throw new Error(second.reason);
    expect(second.response.id).toBe("U-relief-0002");
    expect(second.unit.proposed_by.handle).toBe("intake-bot");
  });
});

describe("intake — rejected, each with its reason, and nothing stored", () => {
  const cases: Array<[string, string, (w: World, p: Record<string, unknown>) => Record<string, unknown>]> = [
    ["no source", "schema", (_w, p) => ({ ...p, source: undefined })],
    ["cmd outside the closed list", "unknown_command", (_w, p) => ({ ...p, red_test: { ...(p.red_test as object), cmd: "constructor" } })],
    ["test id read as an option", "unsafe_test_id", (_w, p) => ({ ...p, red_test: { ...(p.red_test as object), test_id: "--config=x" } })],
    ["another repo", "repo_mismatch", (_w, p) => ({ ...p, repo: "someone/else" })],
    ["unknown unit_commit", "unknown_commit", (w, p) => ((w.git.parentsOf = {}), p)],
    ["parent is not base_sha", "parent_mismatch", (w, p) => ((w.git.parentsOf = { [UNIT_COMMIT]: [UNIT_COMMIT] }), p)],
    ["a merge commit", "parent_mismatch", (w, p) => ((w.git.parentsOf = { [UNIT_COMMIT]: [BASE, BASE] }), p)],
    ["diff modifies a file", "not_add_only", (w, p) => (w.git.diff.push(added("src/a.ts", { status: "M", oldMode: "100644" })), p)],
    ["diff deletes a file", "not_add_only", (w, p) => (w.git.diff.push(added("tests/b.test.ts", { status: "D", newMode: "000000" })), p)],
    ["diff renames a test", "not_add_only", (w, p) => (w.git.diff.push(added("tests/c.test.ts", { status: "R", oldMode: "100644" })), p)],
    ["a file that is not a test", "not_a_test", (w, p) => (w.git.diff.push(added("src/helper.ts")), p)],
    ["red_test.path not in the diff", "red_test_missing", (w, p) => ((w.git.diff = [added("tests/other.test.ts")]), p)],
    ["a symlink", "special_file", (w, p) => (w.git.diff.push(added("tests/l.test.ts", { newMode: "120000" })), p)],
    ["a submodule", "special_file", (w, p) => (w.git.diff.push(added("tests/s.test.ts", { newMode: "160000" })), p)],
    ["an executable", "special_file", (w, p) => (w.git.diff.push(added("tests/x.test.ts", { newMode: "100755" })), p)],
    ["a file too large to read", "file_too_large", (w, p) => (w.git.diff.push(added("tests/h.test.ts", { tooLarge: true })), p)],
    ["a binary", "binary_file", (w, p) => (w.git.diff.push(added("tests/b.test.ts", { binary: true })), p)],
    ["a mode change", "mode_change", (w, p) => (w.git.diff.push(added("tests/m.test.ts", { status: "M", oldMode: "100644", newMode: "100755" })), p)],
    ["a diff too large to read", "diff_too_large", (w, p) => ((w.git.tooLarge = true), p)],
    ["a red check on base", "base_checks_red", (w, p) => (w.checks.red.add(w.config.required_checks[0] ?? ""), p)],
  ];

  it.each(cases)("%s → %s, before any test run", async (_name, reason, arrange) => {
    const result = await intake(arrange(w, proposal()), w);
    expect(reasonOf(result)).toBe(reason);
    expect(w.runner.requests).toHaveLength(0);
    expect(w.store.pendingProposals(w.config.repo, handleOf(proposal()))).toBe(0);
  });

  it("schema and config failures do not even reach git or the checks", async () => {
    await intake({ ...proposal(), red_test: { path: RED_PATH, test_id: "t", cmd: "nope" } }, w);
    expect(w.git.calls + w.checks.calls).toBe(0);
  });

  it("checks on base are read only after git agreed", async () => {
    w.git.parentsOf = {};
    await intake(proposal(), w);
    expect(w.checks.calls).toBe(0);
  });

  const failed = (output: string) => run("failed", output);
  const ok = run("passed", "ok");
  const runs: Array<[string, string, RunResult[]]> = [
    ["a test that passes", "red_passes", [ok]],
    ["exit 1 but the case passed (a hook failed)", "red_passes", [{ ...ok, exitCode: 1 }]],
    ["red 2 of 3", "red_flaky", [failed("boom"), failed("boom"), ok]],
    ["red 1 of 3", "red_flaky", [ok, failed("boom"), ok]],
    ["an unstable failure hash", "failure_unstable", [failed("boom 1"), failed("boom 2")]],
    ["a killed run", "runner_error", [failed("boom"), { ...failed(""), exitCode: null }]],
    ["a file that fails to load (exit 1, no case)", "load_error", [{ ...failed("SyntaxError"), loadError: true, cases: [] }]],
    ["a load error on the 3rd run only", "load_error", [failed("boom"), failed("boom"), { ...failed("x"), loadError: true }]],
    ["no case selected, exit 1", "red_not_isolated", [{ ...failed("No test found"), cases: [] }]],
    ["only skipped cases", "red_not_isolated", [{ ...failed("x"), cases: [{ file: RED_PATH, ancestorTitles: [], title: TEST_ID, status: "skipped" }] }]],
    [
      "-t matched two cases (substring)",
      "red_not_isolated",
      [
        {
          ...failed("x"),
          cases: [
            { file: RED_PATH, ancestorTitles: [], title: TEST_ID, status: "failed" },
            { file: RED_PATH, ancestorTitles: [], title: `${TEST_ID} again`, status: "passed" },
          ],
        },
      ],
    ],
    [
      "the red case is in another file than red_test.path",
      "red_wrong_file",
      [{ ...failed("x"), cases: [{ file: `${RED_PATH}.bak.test.ts`, ancestorTitles: [], title: TEST_ID, status: "failed" }] }],
    ],
    [
      "the case that ran sits in a describe the id does not name",
      "test_id_mismatch",
      [{ ...failed("x"), cases: [{ file: RED_PATH, ancestorTitles: ["suite"], title: TEST_ID, status: "failed" }] }],
    ],
  ];

  it.each(runs)("%s → %s, after exactly 3 runs", async (_name, reason, results) => {
    w.runner.results = results;
    expect(reasonOf(await intake(proposal(), w))).toBe(reason);
    expect(w.runner.requests).toHaveLength(3);
    expect(w.store.pendingProposals(w.config.repo, handleOf(proposal()))).toBe(0);
  });

  it("a case inside describes is named by its path joined with \" > \", the form -t matches", async () => {
    const nested = { file: RED_PATH, ancestorTitles: ["store", "expiry"], title: "lapses (15 min)", status: "failed" as const };
    w.runner.results = [run("failed", "boom", { cases: [nested] })];
    const withId = (testId: string) => ({ ...proposal(), red_test: { path: RED_PATH, test_id: testId, cmd: "vitest-one" } });
    expect(reasonOf(await intake(withId("store expiry lapses (15 min)"), w))).toBe("test_id_mismatch");
    expect(reasonOf(await intake(withId("store > expiry > lapses (15 min)"), w))).toBe("accepted");
    expect(w.runner.requests.at(-1)?.argv.at(-1)).toBe("^store > expiry > lapses \\(15 min\\)$");
  });

  it("3 reds that differ only in time, duration and absolute paths are one stable failure", async () => {
    w.runner.results = [
      run("failed", "at /tmp/a/x.ts 10:00:01 (3ms)", { root: "/tmp/a" }),
      run("failed", "at /tmp/b/x.ts 11:20:41 (9ms)", { root: "/tmp/b" }),
      run("failed", "at /home/c/x.ts 12:00:00 (1.5 s)", { root: "/home/c" }),
    ];
    expect(reasonOf(await intake(proposal(), w))).toBe("accepted");
  });

  it("the sixth pending proposal of a repo is refused before running anything (I11)", async () => {
    for (let i = 0; i < 5; i++) expect(reasonOf(await intake(proposal(), w))).toBe("accepted");
    const before = w.runner.requests.length;
    expect(reasonOf(await intake(proposal(), w))).toBe("queue_full");
    expect(w.runner.requests.length).toBe(before);
    expect(w.store.pendingProposals(w.config.repo, handleOf(proposal()))).toBe(5);
  });

  it("the queue is per proposer: a full one does not stop another (I11, RELE-52)", async () => {
    for (let i = 0; i < 5; i++) await intake(proposal(), w);
    const other = { ...proposal(), proposed_by: { handle: "arch-bot", model: "m", harness: "h" } };
    expect(reasonOf(await intake(other, w))).toBe("accepted");
    expect(w.store.pendingProposals(w.config.repo, "arch-bot")).toBe(1);
  });

  it("the store counts again inside its own transaction (two racing proposals)", async () => {
    for (let i = 0; i < 4; i++) await intake(proposal(), w);
    const racing = [intake(proposal(), w), intake(proposal(), w)];
    expect((await Promise.all(racing)).map(reasonOf).sort()).toEqual(["accepted", "queue_full"]);
    expect(w.store.pendingProposals(w.config.repo, handleOf(proposal()))).toBe(5);
  });
});
