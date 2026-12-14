/**
 * Adversarial pass on RELE-57 (round 1, ff07e3e). The promise (README, «Propuestas»): intake answers
 * `503` with `Retry-After: 60` once its 25 s budget is spent, and «la instalación en curso termina (y
 * un reintento que llega mientras sigue en curso la espera en vez de empezar otra, RELE-56)»; the
 * ratchet `A4-runner-retry-during-install.test.ts` holds it for `DockerRunner` called in process.
 *
 * H1 (A4, retry): RELE-57 puts `DockerRunner` behind `relevo-runner`, and `relevo-desk` only ever
 * reaches it through `HttpRunner`. The service runs one run at a time, and a cancelled run keeps
 * its slot until it settles; `DockerRunner` does not kill a running install (README: «la
 * instalación en curso termina»). So the proposer who retries as told, while the cancelled run's
 * cold `npm ci` still runs (an install longer than the 25 s budget plus the 60 s wait), no longer
 * waits for that install: the service answers `503 busy`, `HttpRunner` turns it into a lost run,
 * and intake refuses the proposal with `409 proposal_refused` / `runner_error`, a refusal where the
 * desk had told the proposer to try again.
 *
 * Triage: ENDURECIMIENTO (doubt noted). The input is real (any repo whose cold install outlasts the
 * budget plus the retry wait), but the failure is closed and converges, like H6 of RELE-22: nothing
 * stored, no verdict on the proposer's test (runner_error is the runner's fault), and a later retry
 * after the install ends succeeds. The doubt: the answer is a 409 refusal, not another 503, and the
 * README line on RELE-56 now describes a path the wired desk never takes. Expected-failure tests
 * (`it.fails`): they turn red the day the retry is served again, and then become plain gates.
 *
 * Fixed in RELE-58: `HttpRunner` takes the service's `503 busy` as «wait and ask again», within the
 * caller's signal (intake's budget) and its own time; the service keeps its one slot. Both H1 pass
 * and stay as permanent gates (ratchet).
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { loadDeskConfig } from "../../../../src/desk/config.js";
import type { IntakePorts } from "../../../../src/desk/intake.js";
import type { ExecOptions, ExecResult } from "../../../../src/desk/runner/exec.js";
import { DockerRunner } from "../../../../src/desk/runner/docker-runner.js";
import { HttpRunner } from "../../../../src/desk/runner/http-runner.js";
import { createRunnerServer } from "../../../../src/runner-service/server.js";
import { FakeChecks, FakeGit, FakeRunner, proposal } from "../../../desk/intake-fakes.js";
import { FakeDocker, OK } from "../../../desk/runner/fake-docker.js";
import { DeskHttp, JOIN } from "../../../http/helpers.js";

const SECRET = "adversarial-runner-secret-0123456789";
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
const servers: Server[] = [];
const desks: DeskHttp[] = [];

function git(...args: string[]): string {
  const flags = ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"];
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  return execFileSync("git", [...flags, ...args], { cwd: clone, env, encoding: "utf8" }).trim();
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "adv-service-retry-"));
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

afterEach(async () => {
  for (const desk of desks.splice(0)) await desk.close();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

async function serve(runner: DockerRunner | FakeRunner): Promise<string> {
  const server = createRunnerServer({ runner, secret: SECRET });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** The real DockerRunner on a fake docker whose first `npm ci` waits for `release`. */
function slowFirstInstall() {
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
  return { runner, release, started, installs: () => installs };
}

describe("A4 · relevo-runner: a retry while the cancelled run's install is still running", () => {
  it("control: in process, the retry waits for the install in flight and runs red", async () => {
    const w = slowFirstInstall();
    const budget = new AbortController();
    const first = w.runner.run({ repo: "o/r", commit, command: "vitest-one", argv: ARGV, signal: budget.signal });
    await w.started;
    budget.abort();
    const retry = w.runner.run({ repo: "o/r", commit, command: "vitest-one", argv: ARGV });
    setTimeout(w.release, 300);
    await first;
    expect((await retry).cases.map((c) => c.status)).toEqual(["failed"]);
    expect(w.installs()).toBe(1);
  });

  it("H1: through HttpRunner the retry is a lost run (503 busy), not the red run it waited for", async () => {
    const w = slowFirstInstall();
    const http = new HttpRunner({ url: await serve(w.runner), secret: SECRET });
    const budget = new AbortController();
    const first = http.run({ repo: "o/r", commit, command: "vitest-one", argv: ARGV, signal: budget.signal });
    await w.started;
    // Intake's budget fires: 503, Retry-After 60. The install goes on, and holds the service's slot.
    budget.abort();
    await first;
    const retry = http.run({ repo: "o/r", commit, command: "vitest-one", argv: ARGV });
    setTimeout(w.release, 300);
    const answer = await retry;
    // The promise: the retry waits for the install in flight and its red run is read.
    expect({ exitCode: answer.exitCode, output: answer.output, cases: answer.cases.map((c) => c.status) })
      .toEqual({ exitCode: 1, output: expect.stringContaining("FAIL m > fails"), cases: ["failed"] });
  });

  it("H1 at the desk: the proposer retries as told and gets 409 runner_error", async () => {
    const remote = new FakeRunner();
    let release = (): void => undefined;
    const installing = new Promise<void>((resolve) => {
      release = resolve;
    });
    // DockerRunner's documented behaviour: a cancelled run's install is not killed, it ends.
    remote.hold = async () => installing;
    const ports: IntakePorts = {
      config: loadDeskConfig("desk.config.json"), git: new FakeGit(), checks: new FakeChecks(),
      runner: new HttpRunner({ url: await serve(remote), secret: SECRET }), budgetMs: 200,
    };
    const desk = await new DeskHttp(undefined, { ...JOIN }, undefined, undefined, undefined, ports).listen();
    desks.push(desk);
    const proposer = desk.tokens.mint("proposer", "intake-bot");
    const propose = () => desk.call("POST", "/desk/v1/units", { token: proposer, body: proposal(), agent: false });
    const first = await propose();
    expect(first.status).toBe(503);
    // The retry (Retry-After) lands while that install still runs on the service.
    const retry = await propose();
    release();
    // The promise: a retry is served or told to wait again (503), never refused as a runner error.
    expect({ status: retry.status, reason: retry.body.reason }).not.toEqual({ status: 409, reason: "runner_error" });
  });
});
