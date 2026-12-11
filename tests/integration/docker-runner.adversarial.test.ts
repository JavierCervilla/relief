/**
 * Adversarial pass on RELE-31, the desk's `DockerRunner`. The promise
 * (README, CHANGELOG): the host's disk is bounded (the checkout is measured
 * before it is made and is never made past `maxCheckoutBytes`), and a runner
 * failure is never the agent's fault (a container killed, the memory limit
 * included, is `exitCode: null`, which intake reads as `runner_error`).
 * A plain `it` in red is an open BLOCKER of this pass; `it.fails` is an open
 * hardening: it turns red once the runner keeps the promise, and then
 * becomes a plain `it`. All three findings of round 4 are fixed: every case
 * here is a plain `it`, a permanent gate (ratchet).
 */

import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { loadDeskConfig } from "../../src/desk/config.js";
import type { ProposalRequest } from "../../src/desk/intake-checks.js";
import { redEvidence } from "../../src/desk/intake-red.js";
import { DockerRunner } from "../../src/desk/runner/docker-runner.js";
import { SpawnExecPort, type ExecOptions, type ExecPort } from "../../src/desk/runner/exec.js";

const IMAGE =
  process.env.RELEVO_RUNNER_IMAGE ??
  "node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070";
const FIXTURE = "tests/integration/fixtures/docker-runner";
const docker = spawnSync("docker", ["info"], { stdio: "ignore" }).status === 0;

/** Bytes under `dir` as `du` counts them (apparent size). */
const du = (dir: string): number =>
  Number(execFileSync("du", ["-sb", dir], { encoding: "utf8" }).split("\t")[0]);

/** Measures the checkout right after `git worktree add`, and can stop there. */
class Probe implements ExecPort {
  readonly #real = new SpawnExecPort();
  checkoutBytes = -1;
  async exec(file: string, args: readonly string[], options: ExecOptions) {
    const r = await this.#real.exec(file, args, options);
    if (file === "git" && args[0] === "worktree" && args[1] === "add") {
      const path = args.at(-2) ?? "";
      if (r.exitCode === 0) this.checkoutBytes = du(path);
    }
    return r;
  }
}

let root = "";

function git(cwd: string, ...args: string[]): string {
  const flags = ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"];
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  return execFileSync("git", [...flags, ...args], { cwd, env, encoding: "utf8" }).trim();
}

/** A repo whose files are committed as raw blobs (no attribute applied on the way in). */
function rawRepo(name: string, files: Record<string, string>): { clone: string; commit: string } {
  const clone = join(root, name);
  mkdirSync(join(clone, "tests"), { recursive: true });
  git(clone, "init", "-q", "-b", "main");
  for (const f of ["package.json", "package-lock.json"]) copyFileSync(join(FIXTURE, f), join(clone, f));
  for (const [path, content] of Object.entries(files)) writeFileSync(join(clone, path), content);
  for (const path of ["package.json", "package-lock.json", ...Object.keys(files)]) {
    const blob = git(clone, "hash-object", "-w", "--no-filters", path);
    git(clone, "update-index", "--add", "--cacheinfo", `100644,${blob},${path}`);
  }
  git(clone, "commit", "-q", "-m", "fixture");
  return { clone, commit: git(clone, "rev-parse", "HEAD") };
}

function runner(clone: string, exec: ExecPort, extra: Record<string, unknown> = {}): DockerRunner {
  const uid = process.getuid?.() ?? 1000;
  const gid = process.getgid?.() ?? 1000;
  const ca = process.env.NODE_EXTRA_CA_CERTS;
  const work = mkdtempSync(join(root, "work-"));
  return new DockerRunner({
    image: IMAGE,
    cloneDir: clone,
    cacheDir: join(root, "cache"),
    workDir: work,
    user: uid === 0 ? "1000:1000" : `${uid}:${gid}`,
    timeoutMs: 120_000,
    ...(ca === undefined ? {} : { depsCaFile: ca }),
    hostEnv: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? root },
    ...extra,
  }, exec);
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "desk-docker-adv-"));
});
afterAll(() => {
  if (root !== "") rmSync(root, { recursive: true, force: true });
});

describe("A11 · the checkout's host disk bound, measured from blob sizes", () => {
  // 256 KiB of `$Id$` in a file with the `ident` attribute: git expands every
  // one to `$Id: <40 hex> $` on checkout (47 bytes for 4), and
  // `working-tree-encoding=UTF-32LE` makes each byte four. The commit packs
  // into a few KiB and its ls-tree says 256 KiB.
  it("never writes more than maxCheckoutBytes for the checkout, whatever its .gitattributes say", async () => {
    const { clone, commit } = rawRepo("ident", {
      ".gitattributes": "*.txt ident working-tree-encoding=UTF-32LE\n",
      "tests/big.txt": "$Id$".repeat(64 * 1024),
    });
    const maxCheckoutBytes = 1024 * 1024;
    const probe = new Probe();
    await runner(clone, probe, { maxCheckoutBytes }).run({
      repo: "o/r", commit, command: "vitest-one", argv: ["npx", "vitest", "run", "tests/x.test.ts"],
    });
    expect(probe.checkoutBytes).toBeGreaterThan(0);
    expect(probe.checkoutBytes).toBeLessThanOrEqual(maxCheckoutBytes);
  }, 300_000);
});

describe.skipIf(!docker)("A8 · a runner limit read as the agent's verdict", () => {
  const proposal = (commit: string, path: string, testId: string) => ({
    unit_commit: commit,
    red_test: { path, test_id: testId, cmd: "vitest-one" },
  }) as unknown as ProposalRequest;
  const config = { ...loadDeskConfig("desk.config.json"), repo: "o/r" };

  // A red test of a real repo that needs more memory than the runner's
  // default 1 GiB (say, the one that shows a memory blow-up). The kernel
  // kills the biggest process of the container: the vitest worker, never
  // the launcher, so no 137 reaches the runner.
  it("a test killed by the memory limit is the runner's: exitCode null, runner_error", async () => {
    const { clone, commit } = rawRepo("oom", {
      "tests/oom.test.ts": `import { describe, it } from "vitest";
describe("cache", () => {
  it("keeps 2 GiB", () => {
    const kept = [];
    for (let i = 0; i < 64; i++) kept.push(Buffer.alloc(32 * 1024 * 1024, 1));
  });
});
`,
    });
    const r = await runner(clone, new SpawnExecPort()).run({
      repo: "o/r", commit, command: "vitest-one", argv: ["npx", "vitest", "run", "tests/oom.test.ts"],
    });
    const verdict = await redEvidence(proposal(commit, "tests/oom.test.ts", "cache > keeps 2 GiB"), runner(clone, new SpawnExecPort()), config);
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(verdict).toMatchObject({ accepted: false, reason: "runner_error" });
  }, 600_000);

  // A red test whose failure message is bigger than reportTmpfsSize: vitest
  // cannot write the whole report into /report, and the cut report reads as
  // the agent's load_error. 1m here so the case stays small; at the default
  // 16m it takes a 16 MiB message, which no real red test prints.
  it("a report that does not fit reportTmpfsSize is the runner's: exitCode null", async () => {
    const { clone, commit } = rawRepo("bigreport", {
      "tests/big.test.ts": `import { it } from "vitest";
it("dumps its state", () => { throw new Error("state: " + "s".repeat(4 * 1024 * 1024)); });
`,
    });
    const r = await runner(clone, new SpawnExecPort(), { reportTmpfsSize: "1m" }).run({
      repo: "o/r", commit, command: "vitest-one", argv: ["npx", "vitest", "run", "tests/big.test.ts"],
    });
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toContain("a runner limit was hit during the run: /report");
  }, 300_000);

  // Siblings of the memory limit (RELE-31 round 4 fix): a fork the pids
  // limit refuses, a /tmp the test fills. Neither reaches the runner as an
  // exit code; the red case would read as the agent's verdict.
  it("a fork refused by the pids limit is the runner's: exitCode null", async () => {
    const { clone, commit } = rawRepo("pids", {
      "tests/pids.test.ts": `import { spawn } from "node:child_process";
import { expect, it } from "vitest";
it("spawns its helpers", async () => {
  const kids = [];
  for (let i = 0; i < 200; i++) {
    const kid = spawn("sleep", ["30"]);
    kid.on("error", () => {});
    kids.push(kid);
  }
  await new Promise((done) => setTimeout(done, 1000));
  for (const kid of kids) kid.kill("SIGKILL");
  expect(1).toBe(2);
});
`,
    });
    const r = await runner(clone, new SpawnExecPort(), { pidsLimit: 64 }).run({
      repo: "o/r", commit, command: "vitest-one", argv: ["npx", "vitest", "run", "tests/pids.test.ts"],
    });
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toContain("a runner limit was hit during the run: pids");
  }, 300_000);

  it("a /tmp the test filled is the runner's: exitCode null", async () => {
    const { clone, commit } = rawRepo("tmpfull", {
      "tests/tmp.test.ts": `import { closeSync, openSync, writeSync } from "node:fs";
import { expect, it } from "vitest";
it("caches its fixtures", () => {
  const fd = openSync("/tmp/fixtures.bin", "w");
  const mib = Buffer.alloc(1024 * 1024, 1);
  try { for (;;) writeSync(fd, mib); } catch { /* ENOSPC */ }
  closeSync(fd);
  expect(1).toBe(2);
});
`,
    });
    const r = await runner(clone, new SpawnExecPort(), { tmpfsSize: "8m" }).run({
      repo: "o/r", commit, command: "vitest-one", argv: ["npx", "vitest", "run", "tests/tmp.test.ts"],
    });
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toContain("a runner limit was hit during the run: /tmp");
  }, 300_000);

  // The control: a red test under every limit is still the agent's red case.
  it("a red test that hits no limit is still the agent's red case", async () => {
    const { clone, commit } = rawRepo("plain", {
      "tests/plain.test.ts": `import { expect, it } from "vitest";
it("fails", () => { expect(1).toBe(2); });
`,
    });
    const r = await runner(clone, new SpawnExecPort()).run({
      repo: "o/r", commit, command: "vitest-one", argv: ["npx", "vitest", "run", "tests/plain.test.ts"],
    });
    expect(r).toMatchObject({ exitCode: 1, loadError: false });
    expect(r.cases.map((c) => c.status)).toEqual(["failed"]);
  }, 300_000);
});
