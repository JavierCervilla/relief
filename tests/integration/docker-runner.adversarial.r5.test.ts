/**
 * Adversarial pass on RELE-31, round 5: the diff 3a197e6..983e811, which
 * reads the runner limits a run hit (`relevo-limits:`) and turns any of
 * them into `exitCode: null`. The promise (README, CHANGELOG): a runner
 * failure is never the agent's fault; a run that hit a runner limit is the
 * runner's. Each case here is a real repo's test that passes with no desk
 * limit and goes red only because of one, with nothing in the new
 * `relevo-limits:` line to tell it apart.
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
import { SpawnExecPort } from "../../src/desk/runner/exec.js";

const IMAGE =
  process.env.RELEVO_RUNNER_IMAGE ??
  "node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070";
const FIXTURE = "tests/integration/fixtures/docker-runner";
const docker = spawnSync("docker", ["info"], { stdio: "ignore" }).status === 0;

let root = "";

function git(cwd: string, ...args: string[]): string {
  const flags = ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"];
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  return execFileSync("git", [...flags, ...args], { cwd, env, encoding: "utf8" }).trim();
}

function repo(name: string, files: Record<string, string>): { clone: string; commit: string } {
  const clone = join(root, name);
  mkdirSync(join(clone, "tests"), { recursive: true });
  git(clone, "init", "-q", "-b", "main");
  for (const f of ["package.json", "package-lock.json"]) copyFileSync(join(FIXTURE, f), join(clone, f));
  for (const [path, content] of Object.entries(files)) writeFileSync(join(clone, path), content);
  git(clone, "add", "-A");
  git(clone, "commit", "-q", "-m", "fixture");
  return { clone, commit: git(clone, "rev-parse", "HEAD") };
}

function runner(clone: string, extra: Record<string, unknown> = {}): DockerRunner {
  const uid = process.getuid?.() ?? 1000;
  const gid = process.getgid?.() ?? 1000;
  const ca = process.env.NODE_EXTRA_CA_CERTS;
  return new DockerRunner({
    image: IMAGE,
    cloneDir: clone,
    cacheDir: join(root, "cache"),
    workDir: mkdtempSync(join(root, "work-")),
    user: uid === 0 ? "1000:1000" : `${uid}:${gid}`,
    timeoutMs: 120_000,
    ...(ca === undefined ? {} : { depsCaFile: ca }),
    hostEnv: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? root },
    ...extra,
  }, new SpawnExecPort());
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "desk-docker-adv-r5-"));
});
afterAll(() => {
  if (root !== "") rmSync(root, { recursive: true, force: true });
});

describe.skipIf(!docker)("A8 · a runner limit read as the agent's verdict (round 5)", () => {
  // Node sizes its V8 heap from the container's memory: 524 MiB under the
  // runner's default `memory: 1g`, 4 GiB on a 16 GiB box. A test that keeps
  // ~700 MiB of JS objects passes on the developer's machine; in the desk
  // its vitest worker dies with "Reached heap limit" before the RSS gets
  // near 1 GiB, so the kernel kills nothing and memory.events says
  // oom_kill 0. The runner's memory limit decided the red.
  it("a test killed by the heap limit the runner's memory cap sets is the runner's: exitCode null", async () => {
    const { clone, commit } = repo("heap", {
      "tests/heap.test.ts": `import { expect, it } from "vitest";
it("indexes a big corpus", () => {
  const index = [];
  for (let i = 0; i < 14_000_000; i++) index.push({ id: i, score: i * 0.5 });
  expect(index.length).toBe(14_000_000);
});
`,
    });
    const r = await runner(clone).run({
      repo: "o/r", commit, command: "vitest-one", argv: ["npx", "vitest", "run", "tests/heap.test.ts"],
    });
    const proposal = {
      unit_commit: commit,
      red_test: { path: "tests/heap.test.ts", test_id: "indexes a big corpus", cmd: "vitest-one" },
    } as unknown as ProposalRequest;
    const config = { ...loadDeskConfig("desk.config.json"), repo: "o/r" };
    const verdict = await redEvidence(proposal, runner(clone), config);
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(verdict).toMatchObject({ accepted: false, reason: "runner_error" });
  }, 300_000);

  // The usual shape of a test that writes to /tmp: a temp file removed in
  // `finally`. The write hits ENOSPC at the runner's tmpfsSize, the test
  // goes red, and the cleanup frees /tmp before the reader looks at it, so
  // statfs says "not full" and `relevo-limits:none`.
  it("a /tmp the test filled and then cleaned up is the runner's: exitCode null", async () => {
    const { clone, commit } = repo("tmpclean", {
      "tests/tmp.test.ts": `import { closeSync, openSync, unlinkSync, writeSync } from "node:fs";
import { expect, it } from "vitest";
it("streams a 16 MiB fixture through /tmp", () => {
  const path = "/tmp/fixture.bin";
  const fd = openSync(path, "w");
  try {
    const mib = Buffer.alloc(1024 * 1024, 1);
    for (let i = 0; i < 16; i++) writeSync(fd, mib);
    expect(true).toBe(true);
  } finally {
    closeSync(fd);
    unlinkSync(path);
  }
});
`,
    });
    const r = await runner(clone, { tmpfsSize: "8m" }).run({
      repo: "o/r", commit, command: "vitest-one", argv: ["npx", "vitest", "run", "tests/tmp.test.ts"],
    });
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
  }, 300_000);
});
