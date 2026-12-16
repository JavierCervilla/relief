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

import { changedSelection, importClosure } from "../../scripts/mutant-select.mjs";

const M = (id: string, file: string, from = "a", to = "b") => ({ id, what: id, file, from, to });
const MUTATIONS = [M("A1", "src/a.ts"), M("B1", "src/b.ts"), M("C1", "src/c.ts"), M("R1", "README.md")];
const TEXTS = new Map([
  ["tests/a.test.ts", 'import { a } from "../src/a.js";\n'],
  ["tests/b.test.ts", 'import { h } from "./support/helper.js";\n'],
  ["tests/support/helper.ts", 'export { b } from "../../src/b.js";\n'],
  ["tests/readme.test.ts", 'readFileSync("README.md")\n'],
]);
const SOURCES = new Map([
  ["src/a.ts", "export const a = 1;\n"],
  ["src/b.ts", 'import { c } from "./c.js";\nexport const b = c;\n'],
  ["src/c.ts", "export const c = 1;\n"],
]);
const read = (file: string) => TEXTS.get(file) ?? SOURCES.get(file);
const pick = (changed: string[], base = MUTATIONS) =>
  changedSelection({ mutations: MUTATIONS, baseMutations: base, changed, texts: TEXTS, read });

describe("RELE-62 · mutations chosen by the diff", () => {
  it("a changed source file selects its own mutations only", () => {
    expect(pick(["src/a.ts"])).toEqual({ all: false, ids: ["A1"] });
  });

  it("a changed test selects the mutations of every source it reaches, through helpers and imports", () => {
    expect(importClosure("tests/b.test.ts", read)).toEqual(["tests/support/helper.ts", "src/b.ts", "src/c.ts"]);
    expect(pick(["tests/b.test.ts"])).toEqual({ all: false, ids: ["B1", "C1"] });
  });

  it("a changed test selects the mutations of a file it names", () => {
    expect(pick(["tests/readme.test.ts"])).toEqual({ all: false, ids: ["R1"] });
  });

  it("a new or changed entry of mutations.json is selected; an untouched one is not", () => {
    const base = [M("A1", "src/a.ts", "x"), M("B1", "src/b.ts"), M("C1", "src/c.ts")];
    expect(pick(["scripts/mutations.json"], base)).toEqual({ all: false, ids: ["A1", "R1"] });
  });

  it("a change to what every mutant run depends on selects the whole battery", () => {
    for (const file of ["vitest.config.ts", "package-lock.json", "package.json", "scripts/mutate.mjs", "scripts/mutant-targets.mjs", "scripts/mutant-select.mjs"]) {
      expect(pick([file]).all).toBe(true);
    }
  });

  it("a diff that reaches no mutation selects none", () => {
    expect(pick(["docs/notes.md", "src/unmutated.ts"])).toEqual({ all: false, ids: [] });
  });
});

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

  it("passes, saying so, when the diff reaches no mutation", () => {
    const box = repo();
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "empty"], { cwd: box });
    writeFileSync(join(box, "docs/notes.md"), "notes\n");
    execFileSync("git", ["add", "-A"], { cwd: box });
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "docs"], { cwd: box });
    const run = battery(box, "--changed=main", "--shard=1/3");
    expect({ status: run.status, said: run.stdout.includes("no mutation") }).toEqual({ status: 0, said: true });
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
    expect(battery?.env?.["BASE"]).toContain("'HEAD^'");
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
