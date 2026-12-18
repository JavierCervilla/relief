/**
 * RELE-62: on a PR the battery runs only the mutations its diff can affect; the whole battery runs
 * every night on main. What the diff misses is not counted caught: it is not run, and the night
 * runs it.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";


const ROOT = resolve(".");
let dir = "";
afterEach(() => {
  if (dir !== "") rmSync(dir, { recursive: true, force: true });
  dir = "";
});

/** A git repo with the battery, one probe, the test that catches its mutation, and one commit on main. */
function repo(): string {
  dir = mkdtempSync(join(tmpdir(), "rele62-changed-"));
  for (const sub of ["scripts", "src", "tests", "docs"]) mkdirSync(join(dir, sub));
  for (const file of ["scripts/mutate.mjs", "scripts/mutant-targets.mjs", "scripts/mutant-select.mjs", "vitest.config.ts"]) cpSync(file, join(dir, file));
  writeFileSync(join(dir, "package.json"), '{ "type": "module" }\n');
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");
  writeFileSync(join(dir, "src/probe.ts"), "export const one = 1;\n");
  writeFileSync(join(dir, "tests/probe.test.ts"), 'import { expect, it } from "vitest";\nimport { one } from "../src/probe";\nit("one", () => { expect(one).toBe(1); });\n');
  writeFileSync(join(dir, "scripts/mutations.json"), JSON.stringify([{ id: "P1", what: "two", file: "src/probe.ts", from: "= 1", to: "= 2" }]));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git("init", "-q", "-b", "main");
  git("-c", "user.email=t@t", "-c", "user.name=t", "add", "-A");
  git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "base");
  git("checkout", "-qb", "pr");
  return dir;
}

function commit(box: string, file: string, text: string): void {
  writeFileSync(join(box, file), text);
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qam", "change"], { cwd: box, stdio: "ignore" });
}

const battery = (box: string, ...args: string[]) =>
  spawnSync("node", ["scripts/mutate.mjs", "--no-baseline", ...args], { cwd: box, encoding: "utf8" });

describe("RELE-62 · mutate.mjs --changed", () => {
  it("runs the mutations of a file the diff changes", () => {
    const box = repo();
    commit(box, "src/probe.ts", "export const one = 1; // touched\n");
    const run = battery(box, "--changed=main");
    expect({ status: run.status, ran: run.stdout.includes("P1  cazada") }).toEqual({ status: 0, ran: true });
  }, 60_000);

  it("follows a changed fixture whose path is not ASCII (git quotes it without -z, RELE-67)", () => {
    const box = repo();
    const reader = 'import { readFileSync } from "node:fs";\nimport { expect, it } from "vitest";\nimport { one } from "../src/probe";\nit("one", () => { expect(one).toBe(Number(readFileSync("docs/año.txt", "utf8"))); });\n';
    writeFileSync(join(box, "docs/año.txt"), "1");
    writeFileSync(join(box, "tests/probe.test.ts"), reader);
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "add", "-A"], { cwd: box });
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "reader"], { cwd: box });
    execFileSync("git", ["branch", "-qf", "main", "HEAD"], { cwd: box });
    commit(box, "docs/año.txt", "1\n");
    const run = battery(box, "--changed=main");
    expect({ status: run.status, ran: run.stdout.includes("P1  cazada") }).toEqual({ status: 0, ran: true });
  }, 60_000);

  it("passes, saying so, when the diff reaches no mutation", () => {
    const box = repo();
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "empty"], { cwd: box });
    writeFileSync(join(box, "docs/notes.md"), "notes\n");
    execFileSync("git", ["add", "-A"], { cwd: box });
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "docs"], { cwd: box });
    const run = battery(box, "--changed=main", "--shard=1/3");
    expect({ status: run.status, said: run.stdout.includes("no mutation") }).toEqual({ status: 0, said: true });
  }, 60_000);

  it("runs the mutation a deleted test used to catch, and its survival fails the shard", () => {
    const box = repo();
    writeFileSync(join(box, "tests/other.test.ts"), 'import { it } from "vitest";\nit("x", () => {});\n');
    execFileSync("git", ["add", "-A"], { cwd: box });
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "other"], { cwd: box });
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "rm", "-q", "tests/probe.test.ts"], { cwd: box });
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "drop the test"], { cwd: box });
    const run = battery(box, "--changed=main");
    expect({ status: run.status, survived: run.stdout.includes("P1  SOBREVIVE") }).toEqual({ status: 1, survived: true });
  }, 60_000);

  it("runs the mutation a weakened test no longer reaches, and its survival fails the shard", () => {
    const box = repo();
    commit(box, "tests/probe.test.ts", 'import { it } from "vitest";\nit("one", () => {});\n');
    const run = battery(box, "--changed=main");
    expect({ status: run.status, survived: run.stdout.includes("P1  SOBREVIVE") }).toEqual({ status: 1, survived: true });
  }, 60_000);

  it("fails, never passes empty, when the base cannot be read", () => {
    const box = repo();
    const run = battery(box, "--changed=no-such-ref");
    expect(run.status).toBe(2);
  }, 60_000);
});

describe("RELE-62 · CI mutates by diff; the night runs the whole battery", () => {
  type Step = { run?: string; with?: Record<string, unknown>; env?: Record<string, string>; uses?: string };
  const jobs = (parse(readFileSync(".github/workflows/ci.yml", "utf8")) as { jobs: Record<string, { steps: Step[] }> }).jobs;

  it("each shard runs the mutations of the diff: against the PR's base, or the previous commit on main", () => {
    const steps = jobs["mutations"]?.steps ?? [];
    const battery = steps.find((step) => step.run?.includes("--shard=") === true);
    expect(battery?.run).toContain('--changed="$BASE"');
    expect(battery?.env?.["BASE"]).toContain("format('origin/{0}', github.base_ref)");
    // A push to main diffs every commit it brings (RELE-67), back to HEAD^ when git lacks that tip.
    expect(battery?.env?.["BASE"]).toContain("github.event.before");
    expect(battery?.run).toContain("BASE=HEAD^");
    // The merge base and HEAD^ need history: a shallow clone has neither.
    expect(steps.find((step) => step.uses?.startsWith("actions/checkout") === true)?.with?.["fetch-depth"]).toBe(0);
  });
});

describe("RELE-62 · the nightly battery names the commit that let a mutation survive", () => {
  it("reads the survivors and timeouts of the shards' logs", async () => {
    const { survivorIds } = await import("../../scripts/mutation-nightly.mjs");
    const log = "✓ A1  cazada — x\n✗ B2  SOBREVIVE — y\n✗ C3  TIMEOUT — its run never ended\n✗ D4: its \"from\" occurs 0 times — actualiza\n";
    expect(survivorIds([log, "✗ B2  SOBREVIVE — y\n"])).toEqual(["B2", "C3", "D4"]);
  });

  it("git bisect finds the commit that weakened the test", () => {
    const box = repo();
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd: box, encoding: "utf8" });
    git("checkout", "-q", "main");
    const broken = () => commit(box, "tests/probe.test.ts", 'import { it } from "vitest";\nit("one", () => {});\n');
    writeFileSync(join(box, "docs/a.md"), "a\n");
    git("add", "-A");
    git("commit", "-qm", "docs");
    broken();
    const culprit = git("rev-parse", "HEAD").trim();
    commit(box, "src/probe.ts", "export const one = 1; // later\n");
    const good = git("rev-list", "--max-parents=0", "HEAD").trim();
    cpSync("scripts/mutation-nightly.mjs", join(box, "..", `${box.split("/").pop()}-nightly.mjs`));
    const helper = join(box, "..", `${box.split("/").pop()}-nightly.mjs`);
    git("bisect", "start", "HEAD", good);
    git("bisect", "run", "node", helper, "probe", "P1");
    const found = git("rev-parse", "refs/bisect/bad").trim();
    rmSync(helper, { force: true });
    expect(found).toBe(culprit);
  }, 120_000);

  it("a probe on a commit whose suite is red is a skip (125), never good (RELE-67)", () => {
    const box = repo();
    commit(box, "tests/probe.test.ts", 'import { expect, it } from "vitest";\nit("red", () => { expect(1).toBe(2); });\n');
    cpSync("scripts/mutation-nightly.mjs", join(box, "..", `${box.split("/").pop()}-probe.mjs`));
    const helper = join(box, "..", `${box.split("/").pop()}-probe.mjs`);
    const probe = spawnSync("node", [helper, "probe", "P1"], { cwd: box, encoding: "utf8" });
    rmSync(helper, { force: true });
    expect(probe.status).toBe(125);
  }, 120_000);

  it("the nightly bisect opens its issue with no log and skips a bisect with equal ends (RELE-67)", () => {
    const flow = readFileSync(".github/workflows/mutation-nightly.yml", "utf8");
    expect(flow).toContain("shopt -s nullglob");
    expect(flow).toContain('[ "$good" != "$(git rev-parse HEAD)" ]');
  });

  it("the nightly workflow runs every mutation on main and bisects only a red battery", () => {
    const flow = parse(readFileSync(".github/workflows/mutation-nightly.yml", "utf8")) as {
      on: { schedule?: unknown[] };
      jobs: Record<string, { if?: string; needs?: string[]; permissions?: Record<string, string>; steps: { run?: string }[] }>;
    };
    const runs = Object.values(flow.jobs).flatMap((job) => job.steps.map((step) => step.run ?? ""));
    const battery = runs.filter((run) => run.includes("scripts/mutate.mjs --shard="));
    expect(flow.on.schedule?.length).toBe(1);
    expect(battery.length).toBe(1);
    expect(battery[0]).not.toContain("--changed");
    expect(flow.jobs["bisect"]?.if).toContain("failure()");
    expect(flow.jobs["bisect"]?.permissions?.["issues"]).toBe("write");
    expect(runs.some((run) => run.includes("git bisect run") && run.includes("probe"))).toBe(true);
  });
});
