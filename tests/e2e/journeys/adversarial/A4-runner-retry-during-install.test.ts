/**
 * Adversarial pass on RELE-22, round 4 (full pass on cb0f5cd). The promise (README, intake): «en el
 * runner Docker [...] la instalación en curso termina (y el reintento la reutiliza)»; intake answers
 * `503` with `Retry-After: 60` once its 25 s budget is spent.
 *
 * H6 (A4, retry): the proposer retries as told, while the cancelled run's `npm ci` of the same
 * lockfile is still running (a cold install longer than the 25 s budget plus the 60 s wait). The
 * retry does not wait for that install to reuse it: it starts a second `npm ci` of the same cache key
 * and waits for its own, so it spends its own budget on the same install and answers `503` again.
 * Proposals converge only on a later retry that starts after the first install is published.
 *
 * Triage: ENDURECIMIENTO. The input is real (a cold install over ~85 s on a large lockfile), but the
 * failure is closed and converges: no wrong verdict, nothing stored twice, one extra install per
 * overlapping retry. `deps.ts` documents the race (both install, the second rename loses); what
 * RELE-22 promises on top is the reuse by the retry.
 *
 * Fixed in RELE-56: an install in flight is shared by every run of the same cache key in the process,
 * so the retry waits for it. H6 passes and stays as a permanent gate (ratchet).
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { ExecOptions, ExecResult } from "../../../../src/desk/runner/exec.js";
import { DockerRunner } from "../../../../src/desk/runner/docker-runner.js";
import { FakeDocker, OK } from "../../../desk/runner/fake-docker.js";

const IMAGE = `node:22-slim@sha256:${"c".repeat(64)}`;
const ARGV = ["npx", "vitest", "run", "tests/a.test.ts", "-t", "^m > fails$"];
const REPORT = {
  testResults: [{
    name: "/work/tests/a.test.ts",
    status: "failed",
    message: "",
    assertionResults: [{ ancestorTitles: ["m"], title: "fails", status: "failed" }],
  }],
};

let root: string;
let clone: string;
let commit: string;

function git(...args: string[]): string {
  const flags = ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"];
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  return execFileSync("git", [...flags, ...args], { cwd: clone, env, encoding: "utf8" }).trim();
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "adv-retry-install-"));
  clone = join(root, "clone");
  mkdirSync(join(clone, "tests"), { recursive: true });
  git("init", "-q", "-b", "main");
  writeFileSync(join(clone, "package.json"), "{}");
  writeFileSync(join(clone, "package-lock.json"), '{"lockfileVersion":3}');
  writeFileSync(join(clone, "tests", "a.test.ts"), "");
  git("add", "-A");
  git("commit", "-q", "-m", "ok");
  commit = git("rev-parse", "HEAD");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A runner whose first `npm ci` waits for `release`; every later one runs at once. */
function world() {
  const fake = new FakeDocker(mkdtempSync(join(root, "docker-")));
  fake.onRun = (reportDir) => {
    writeFileSync(join(reportDir, "report.json"), JSON.stringify(REPORT));
    return { ...OK, exitCode: 1, output: "FAIL m > fails" };
  };
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let installs = 0;
  let firstStarted = (): void => undefined;
  const started = new Promise<void>((resolve) => {
    firstStarted = resolve;
  });
  const exec = fake.exec.bind(fake);
  fake.exec = async (file: string, args: readonly string[], options: ExecOptions): Promise<ExecResult> => {
    if (file === "docker" && args[0] === "exec" && args.includes("npm")) {
      installs += 1;
      if (installs === 1) {
        firstStarted();
        await held;
      }
    }
    return exec(file, args, options);
  };
  const runner = new DockerRunner({
    image: IMAGE, cloneDir: clone, cacheDir: mkdtempSync(join(root, "cache-")),
    workDir: mkdtempSync(join(root, "work-")), user: "1000:1000", timeoutMs: 5_000,
    maxOutputBytes: 4096, hostEnv: { PATH: process.env.PATH ?? "" },
  }, fake);
  return { fake, runner, release, started, installs: () => installs };
}

const request = (signal: AbortSignal) => ({ repo: "o/r", commit, command: "vitest-one", argv: ARGV, signal });

describe("A4 · a retry while the cancelled run's install is still running", () => {
  it("control: a retry after the install ended reuses it (one npm ci)", async () => {
    const w = world();
    const budget = new AbortController();
    const first = w.runner.run(request(budget.signal));
    await w.started;
    budget.abort();
    w.release();
    expect((await first).output).toMatch(/cancelled/);
    const retry = await w.runner.run(request(new AbortController().signal));
    expect(retry.cases.map((c) => c.status)).toEqual(["failed"]);
    expect(w.installs()).toBe(1);
  });

  it("H6: the retry reuses the install in flight instead of starting a second npm ci", async () => {
    const w = world();
    const budget = new AbortController();
    const first = w.runner.run(request(budget.signal));
    await w.started;
    // Intake's budget fires: 503, Retry-After 60. The install goes on.
    budget.abort();
    // The proposer retries while that install is still running.
    const retry = w.runner.run(request(new AbortController().signal));
    const raced = await Promise.race([retry.then(() => "retry ended"), new Promise((r) => setTimeout(r, 300, "waiting"))]);
    w.release();
    await Promise.all([first, retry]);
    // The promise: the retry reuses the install that was running, so the lockfile is installed once.
    expect({ raced, installs: w.installs() }).toEqual({ raced: "waiting", installs: 1 });
  });
});
