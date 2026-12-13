/**
 * Adversarial pass on RELE-31, round 7: the diff a6da2e1..2b9ee65 (CodeRabbit's minor findings). The promise
 * (README, CHANGELOG): a container docker would not remove «se cuenta al final de la salida de la ejecución, sin
 * cambiar su veredicto», a runner failure is never the agent's fault, and the deps cache holds `maxCacheEntries`
 * entries, the installs in flight of this process counted, so «llena, una entrada nueva es un fallo del runner».
 *
 * H1 (A3): the note about a container docker kept goes into `RunResult.output`, and intake hashes the whole output
 * of each of its three runs. The note names the container (`relevo-run-<uuid>`, new each run), so one daemon
 * hiccup on `docker rm` turns an honest, stable red into `failure_unstable`, a reason that blames the agent's test.
 *
 * H2 (A1): the slot check counts an install of the same key already in flight as one more entry. Two runs of the
 * same lockfile at once with one free slot (here an empty cache under `maxCacheEntries: 1`, in production 31 of 32)
 * leave the second one with «the deps cache is full», although it adds no entry. Before the diff both installed and
 * the second used the first's entry.
 *
 * Triage: H1 BLOQUEANTE: a daemon fault, not a crafted input, and a runner failure read as the agent's. H2
 * ENDURECIMIENTO: its effect is a retryable `runner_error`, never the agent's verdict, and it needs exactly one free
 * slot and two concurrent installs. Both fixed: the note goes to `RunResult.retained`, never to the output, and the
 * slot check counts the key once. Both are plain `it` now, gates for good.
 *
 * Unit level, on the runner's own fake docker: the faults are the daemon's, and a real daemon cannot be made to
 * refuse a removal on demand.
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { loadDeskConfig } from "../../../../src/desk/config.js";
import type { ProposalRequest } from "../../../../src/desk/intake-checks.js";
import { redEvidence } from "../../../../src/desk/intake-red.js";
import { DockerRunner } from "../../../../src/desk/runner/docker-runner.js";
import { FakeDocker, OK } from "../../../desk/runner/fake-docker.js";

const IMAGE = `node:22-slim@sha256:${"c".repeat(64)}`;
const ARGV = ["npx", "vitest", "run", "tests/a.test.ts", "-t", "^m > fails$"];
const RED = {
  testResults: [{
    name: "/work/tests/a.test.ts",
    status: "failed",
    message: "",
    assertionResults: [{
      ancestorTitles: ["m"], title: "fails", status: "failed",
      failureMessages: ["AssertionError: expected 1 to be 2"],
    }],
  }],
};

let root = "";
let clone = "";
let commit = "";
let fake: FakeDocker;

function git(...args: string[]): string {
  const flags = ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"];
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  return execFileSync("git", [...flags, ...args], { cwd: clone, env, encoding: "utf8" }).trim();
}

function runner(extra: Record<string, unknown> = {}): DockerRunner {
  return new DockerRunner({
    image: IMAGE, cloneDir: clone, cacheDir: join(root, "cache"), workDir: mkdtempSync(join(root, "work-")),
    user: "1000:1000", timeoutMs: 5_000, hostEnv: { PATH: process.env.PATH ?? "" }, ...extra,
  }, fake);
}

const proposal = () => ({
  unit_commit: commit,
  red_test: { path: "tests/a.test.ts", test_id: "m > fails", cmd: "vitest-one" },
}) as unknown as ProposalRequest;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "desk-adv-r7-"));
  clone = join(root, "clone");
  mkdirSync(join(clone, "tests"), { recursive: true });
  git("init", "-q", "-b", "main");
  writeFileSync(join(clone, "package.json"), "{}");
  writeFileSync(join(clone, "package-lock.json"), '{"lockfileVersion":3}');
  writeFileSync(join(clone, "tests", "a.test.ts"), "");
  git("add", "-A");
  git("commit", "-q", "-m", "fixture");
  commit = git("rev-parse", "HEAD");
});
afterAll(() => {
  if (root !== "") rmSync(root, { recursive: true, force: true });
});
beforeEach(() => {
  rmSync(join(root, "cache"), { recursive: true, force: true });
  fake = new FakeDocker(mkdtempSync(join(root, "docker-")));
  fake.onRun = (reportDir) => {
    writeFileSync(join(reportDir, "report.json"), JSON.stringify(RED));
    return { ...OK, exitCode: 1, output: "not ok 1 - tests/a.test.ts > m > fails\nAssertionError: expected 1 to be 2" };
  };
});

describe("A3 · a container docker kept, told in the output intake hashes (round 7)", () => {
  const config = () => ({ ...loadDeskConfig("desk.config.json"), repo: "o/r" });

  it("control: the same honest red with every container removed is accepted", async () => {
    const verdict = await redEvidence(proposal(), runner(), config());
    expect(verdict).toHaveProperty("failure_hash");
  });

  it("an honest red whose first test container docker would not remove is still accepted", async () => {
    let first = "";
    fake.onRemove = (name) => {
      if (first === "" && name.startsWith("relevo-run-")) first = name;
      return name === first ? { ...OK, exitCode: 1, output: "Error response from daemon: device or resource busy" } : OK;
    };
    const verdict = await redEvidence(proposal(), runner(), config());
    // Was { accepted: false, reason: "failure_unstable" }: the runner's note in one run's hashed output.
    expect(verdict).toHaveProperty("failure_hash");
  });
});

describe("A1 · two installs of the same lockfile with one free cache slot (round 7)", () => {
  it("both runs of the same commit get the modules: the second adds no entry to the cache", async () => {
    const r = runner({ maxCacheEntries: 1 });
    const both = await Promise.all([r.run({ repo: "o/r", commit, command: "vitest-one", argv: ARGV }),
      r.run({ repo: "o/r", commit, command: "vitest-one", argv: ARGV })]);
    expect(readdirSync(join(root, "cache")).filter((e) => !e.startsWith("."))).toHaveLength(1);
    // Was one of them { exitCode: null, output: "runner: the deps cache is full (maxCacheEntries 1)…" }.
    expect(both.map((x) => x.exitCode)).toEqual([1, 1]);
  });
});
