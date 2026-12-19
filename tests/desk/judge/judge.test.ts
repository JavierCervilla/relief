/**
 * The judge's J1-J3 (RELE-11) against a real temp git repo and a fake forge: the first red rung
 * decides with its reason, the later rungs are skipped, and a submission that passes J1-J3 keeps
 * judging with J4-J6 pending.
 */

import { matchesGlob } from "node:path";

import { minimatch } from "minimatch";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { loadDeskConfig } from "../../../src/desk/config.js";
import { ExecGitPort } from "../../../src/desk/git-port.js";
import { judge, type JudgeDeps } from "../../../src/desk/judge/judge.js";
import { isAllowed, isProtected } from "../../../src/desk/judge/paths.js";
import { RepoGlobSchema } from "../../../src/desk/primitives.js";
import { SubmissionResponseSchema, unreviewedFor } from "../../../src/desk/protocol.js";
import { leaseBranch, type Judgement, type SubmissionCase } from "../../../src/desk/store/desk-store.js";
import type { Unit } from "../../../src/desk/unit.js";
import { buildRepo, judgePorts, FakeForge, PR_URL, unitOf, type Built, type Scenario } from "./scenarios.js";

let built: Built;
let forge: FakeForge;
let deps: JudgeDeps;

beforeAll(() => {
  built = buildRepo();
});
afterAll(() => built.repo.dispose());
beforeEach(() => {
  forge = new FakeForge();
  deps = { config: loadDeskConfig("desk.config.json"), git: new ExecGitPort(built.repo.dir), forge, ...judgePorts() };
});

/** The head branch of the lease `caseFor` names (RELE-54). */
const BRANCH = leaseBranch("L-0123456789");

function caseFor(head: string, extra: Partial<SubmissionCase> = {}): SubmissionCase {
  return {
    id: "S-0123456789",
    handle: "alice",
    lease_id: "L-0123456789",
    pr_url: PR_URL,
    head_sha: head,
    unit: unitOf(built),
    prConflict: false,
    ...extra,
  };
}

/** Judges `scenario` with an honest pull request (on the lease's branch, head = the scenario's commit). */
async function judged(scenario: Scenario, unit?: Unit): Promise<Judgement> {
  const head = built.heads[scenario];
  forge.open(PR_URL, BRANCH, head);
  const result = await judge(caseFor(head, unit === undefined ? {} : { unit }), deps);
  const wire = { ...result, head_sha: head, unreviewed: unreviewedFor(result.verdict) };
  expect(SubmissionResponseSchema.safeParse(wire).error?.issues ?? []).toEqual([]);
  return result;
}

const statuses = (j: Judgement): string => j.steps.map((s) => `${s.step}:${s.status}`).join(" ");
const verdictOf = (j: Judgement): string => `${j.verdict ?? "judging"} ${j.reason ?? ""}`.trim();

describe("J1-J3 all green", () => {
  it("keeps judging with no verdict, J4-J6 pending", async () => {
    const result = await judged("good");
    expect(verdictOf(result)).toBe("judging");
    expect(statuses(result)).toBe("J1:pass J2:pass J3:pass J4:pending J5:pending J6:pending");
  });

  it("a diff of exactly diff_budget_lines passes", async () => {
    expect(verdictOf(await judged("atBudget"))).toBe("judging");
  });
});

describe("J1 lease_invalid", () => {
  it("a lease that is not the sender's live lease (the store says so with unit null)", async () => {
    forge.open(PR_URL, BRANCH, built.heads.good);
    const result = await judge(caseFor(built.heads.good, { unit: null }), deps);
    expect(verdictOf(result)).toBe("REJECTED lease_invalid");
    expect(statuses(result)).toBe("J1:fail J2:skipped J3:skipped J4:skipped J5:skipped J6:skipped");
  });

  it("a pull request whose head branch carries another lease (RELE-54: not the sender's work)", async () => {
    forge.open(PR_URL, leaseBranch("L-9876543210"), built.heads.good);
    const result = await judge(caseFor(built.heads.good), deps);
    expect(verdictOf(result)).toBe("REJECTED lease_invalid");
    expect(result.steps[0]?.detail).toBe("the pull request's head branch is not relevo/leases/L-0123456789");
  });

  it("the branch is matched whole and exactly: no other name, prefix, suffix or case", async () => {
    for (const ref of ["main", "L-0123456789", "relevo/leases/L-01234567890", "x/relevo/leases/L-0123456789", "relevo/leases/l-0123456789"]) {
      forge.open(PR_URL, ref, built.heads.good);
      expect(verdictOf(await judge(caseFor(built.heads.good), deps)), ref).toBe("REJECTED lease_invalid");
    }
  });

  it("a pull request whose head is not head_sha", async () => {
    forge.open(PR_URL, BRANCH, built.heads.outside);
    expect(verdictOf(await judge(caseFor(built.heads.good), deps))).toBe("REJECTED lease_invalid");
  });

  it("a pull request in another repo, by its URL or by what the forge says", async () => {
    const elsewhere = "https://github.com/someone/fork/pull/7";
    forge.open(elsewhere, BRANCH, built.heads.good);
    expect(verdictOf(await judge(caseFor(built.heads.good, { pr_url: elsewhere }), deps))).toBe("REJECTED lease_invalid");
    // Its head branch in the unit's repo, so only the repo it targets is wrong.
    forge.open(PR_URL, BRANCH, built.heads.good, "someone/fork", "javiercervilla/relief");
    expect(verdictOf(await judge(caseFor(built.heads.good), deps))).toBe("REJECTED lease_invalid");
  });

  it("a pull request from a fork, on a branch with the lease's name (RELE-22)", async () => {
    forge.open(PR_URL, BRANCH, built.heads.good, "javiercervilla/relief", "someone/relief");
    const result = await judge(caseFor(built.heads.good), deps);
    expect(verdictOf(result)).toBe("REJECTED lease_invalid");
    expect(result.steps[0]?.detail).toBe("the pull request's head branch is not in the unit's repo");
  });

  it("the head repo compares without case, as GitHub's owner and name do", async () => {
    forge.open(PR_URL, BRANCH, built.heads.good, "javiercervilla/relief", "JavierCervilla/Relief");
    expect(verdictOf(await judge(caseFor(built.heads.good), deps))).toBe("judging");
  });

  it("no such pull request", async () => {
    expect(verdictOf(await judge(caseFor(built.heads.good), deps))).toBe("REJECTED lease_invalid");
  });

  it("a lease bound to another pull request (one PR per lease)", async () => {
    forge.open(PR_URL, BRANCH, built.heads.good);
    expect(verdictOf(await judge(caseFor(built.heads.good, { prConflict: true }), deps))).toBe("REJECTED lease_invalid");
  });
});

describe("J2 not_descendant", () => {
  it("a head rebased onto base, without unit_commit", async () => {
    const result = await judged("rebased");
    expect(verdictOf(result)).toBe("REJECTED not_descendant");
    expect(statuses(result)).toBe("J1:pass J2:fail J3:skipped J4:skipped J5:skipped J6:skipped");
  });
});

describe("J3 protected_path", () => {
  it.each<Scenario>(["github", "redTest", "lockfile", "renamedTest", "gitDir"])("%s", async (scenario) => {
    const result = await judged(scenario);
    expect(verdictOf(result)).toBe("REJECTED protected_path");
    expect(statuses(result)).toBe("J1:pass J2:pass J3:fail J4:skipped J5:skipped J6:skipped");
  });

  it("protected wins over outside allowed_paths", async () => {
    expect(verdictOf(await judged("outsideAndProtected"))).toBe("REJECTED protected_path");
  });

  it("the red test and the repo's defaults count even when the unit's own list drops them", async () => {
    const unit = { ...unitOf(built), protected_paths: ["docs/**"] };
    expect(verdictOf(await judged("redTest", unit))).toBe("REJECTED protected_path");
    expect(verdictOf(await judged("lockfile", unit))).toBe("REJECTED protected_path");
    expect(verdictOf(await judged("github", unit))).toBe("REJECTED protected_path");
  });

  it("the red test is protected on its own, even where the repo's test globs miss it", async () => {
    deps = { ...deps, config: { ...deps.config, test_globs: ["spec/**"] } };
    const unit = { ...unitOf(built), protected_paths: ["docs/**"] };
    expect(verdictOf(await judged("redTest", unit))).toBe("REJECTED protected_path");
  });

  it("a lockfile under a dot directory the unit allows is protected (dot: true)", async () => {
    const head = built.repo.commitOn(built.unitCommit, () => built.repo.write(".config/package.json", "{}\n"));
    forge.open(PR_URL, BRANCH, head);
    const unit = { ...unitOf(built), allowed_paths: [".config/**"] };
    expect(verdictOf(await judge(caseFor(head, { unit }), deps))).toBe("REJECTED protected_path");
  });

  it(".git is protected even when the unit allows everything", async () => {
    const unit = { ...unitOf(built), allowed_paths: ["**", "*"] };
    const result = await judged("gitDir", unit);
    expect(verdictOf(result)).toBe("REJECTED protected_path");
    expect(result.steps[2]?.detail).toBe("protected path: <unprintable path>");
  });

  it("the detail names the file in the desk's words", async () => {
    expect((await judged("github")).steps[2]?.detail).toBe("protected path: .github/workflows/ci.yml");
  });
});

describe("J3 scope_violation", () => {
  it.each<Scenario>([
    "outside",
    "lateNulAdded",
    "lateNulModified",
    "symlink",
    "submodule",
    "modeChange",
    "overBudget",
    "dotFile",
    "huge",
  ])("%s", async (scenario) => {
    const result = await judged(scenario);
    expect(verdictOf(result)).toBe("REJECTED scope_violation");
    expect(statuses(result)).toBe("J1:pass J2:pass J3:fail J4:skipped J5:skipped J6:skipped");
  });

  it("a binary is refused for its content past byte 8000, not for where it is", async () => {
    const unit = { ...unitOf(built), allowed_paths: ["src/**"] };
    expect((await judged("lateNulAdded", unit)).steps[2]?.detail).toBe("binary: src/desk/store/data.ts");
    expect((await judged("lateNulModified", unit)).steps[2]?.detail).toBe("binary: src/desk/store/lease.ts");
  });

  it("each special file says what it is", async () => {
    expect((await judged("symlink")).steps[2]?.detail).toBe("symlink or submodule: src/desk/store/link.ts");
    expect((await judged("submodule")).steps[2]?.detail).toBe("symlink or submodule: src/desk/store/sub");
    expect((await judged("modeChange")).steps[2]?.detail).toBe("mode change: src/desk/store/lease.ts");
    expect((await judged("overBudget")).steps[2]?.detail).toBe("121 lines added and removed, over diff_budget_lines 120");
    expect((await judged("huge")).steps[2]?.detail).toBe("over 262144 bytes: src/desk/store/huge.ts");
  });
});

describe("infrastructure failures are not verdicts", () => {
  it("a forge that cannot be reached throws", async () => {
    forge.down = true;
    await expect(judge(caseFor(built.heads.good), deps)).rejects.toThrow(/forge/);
  });

  it("a head the desk's clone does not have throws", async () => {
    const missing = "0123456789012345678901234567890123456789";
    forge.open(PR_URL, BRANCH, missing);
    await expect(judge(caseFor(missing), deps)).rejects.toThrow(/clone/);
  });

  it("a unit of a repo this desk has no clone of throws", async () => {
    const other = "https://github.com/other/repo/pull/7";
    forge.open(other, BRANCH, built.heads.good, "other/repo");
    const unit = { ...unitOf(built), repo: "other/repo" };
    await expect(judge(caseFor(built.heads.good, { unit, pr_url: other }), deps)).rejects.toThrow(/clone/);
  });
});

describe("the judge's glob reading (dot: false, and .git refused whatever the glob)", () => {
  it("* and ** do not match a dot segment", () => {
    expect(isAllowed("a.ts", ["*"])).toBe(true);
    expect(isAllowed(".env", ["*"])).toBe(false);
    expect(isAllowed(".git", ["*"])).toBe(false);
    expect(isAllowed("src/.env", ["src/**"])).toBe(false);
    expect(isAllowed("src/.env", ["src/.env"])).toBe(true);
  });

  it(".git is never allowed and always protected, even when a glob names it", () => {
    for (const path of [".git/config", ".GIT/hooks/x", ".git./config", "sub/.git/config"]) {
      expect(isAllowed(path, [".git/**", ".GIT/**", ".git./**", "sub/.git/**", "**"])).toBe(false);
      expect(isProtected(path, [])).toBe(true);
    }
  });

  it("protected globs fail closed with dot: true, allowed globs keep dot: false", () => {
    expect(isProtected(".config/package.json", ["**/package.json"])).toBe(true);
    expect(isProtected(".foo/.eslintrc.json", ["**/.eslintrc*"])).toBe(true);
    expect(isProtected("tests/.cache/x.test.ts", ["tests/**/*.test.ts"])).toBe(true);
    expect(isProtected(".env", ["[.]env"])).toBe(true);
    expect(isProtected("a/.env", ["a/{x,.env}"])).toBe(true);
    expect(isProtected("github/x.yml", [".github/**"])).toBe(false);
    expect(isProtected("a/.env", ["{.env,x}"])).toBe(false);
    expect(isProtected("x,.b", ["{x,y},.b"])).toBe(true);
    expect(isAllowed(".config/package.json", ["**/package.json"])).toBe(false);
  });

  it.each([
    ["web/.npmrc", "{,**/}.npmrc"],
    [".npmrc", "{,**/}.npmrc"],
    [".env", "{,src/}.env"],
    ["src/.env", "{,src/}.env"],
    ["lib/.eslintrc.json", "{src/,lib/}.eslintrc*"],
    ["packages/web/.eslintrc.js", "{,packages/*/}.eslintrc*"],
    [".env", "*.env"],
    [".env", "**/*.env"],
    [".test.ts", "**/*.test.ts"],
  ])("protected with dot: true (RELE-11 round 3, H5): %s by %s", (path, glob) => {
    expect(RepoGlobSchema.safeParse(glob).success).toBe(true);
    expect(isProtected(path, [glob])).toBe(true);
  });

  it("differential: over schema-valid globs, protected is minimatch dot: true and never less than node's matcher", () => {
    const parts = ["*", "**", "?", ".env", "*.env", ".npmrc", "{,src/}", "{,**/}", "[.]x", "src", "{a,.b}", ".eslintrc*"];
    const paths = [".env", "src/.env", "a/b/.env", ".npmrc", "web/.npmrc", ".x", "src/.x", ".b", "a", "x.env", ".eslintrc.js"];
    const dotTrue = { dot: true, nonegate: true, nocomment: true, windowsPathsNoEscape: true, platform: "linux" } as const;
    let checked = 0;
    for (const a of parts) {
      for (const b of ["", ...parts]) {
        const glob = b === "" ? a : `${a}${a.endsWith("/") ? "" : "/"}${b}`;
        if (!RepoGlobSchema.safeParse(glob).success) continue;
        for (const path of paths) {
          checked += 1;
          expect({ glob, path, got: isProtected(path, [glob]) }).toEqual({ glob, path, got: minimatch(path, glob, dotTrue) });
          if (matchesGlob(path, glob)) expect({ glob, path, protected: isProtected(path, [glob]) }).toEqual({ glob, path, protected: true });
        }
      }
    }
    expect(checked).toBeGreaterThan(500);
  });

  it("a protected glob catches what it names, and nothing else", () => {
    expect(isProtected("package-lock.json", ["**/package-lock.json"])).toBe(true);
    expect(isProtected("pkg/package-lock.json", ["**/package-lock.json"])).toBe(true);
    expect(isProtected("src/a.ts", ["**/package-lock.json"])).toBe(false);
  });
});
