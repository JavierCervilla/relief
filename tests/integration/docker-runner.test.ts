/**
 * The Docker runner (RELE-31) against a real Docker daemon: a throwaway repo
 * with the lockfile of `fixtures/docker-runner/` (vitest 5.1.2) and a few test
 * files, run in the pinned image. It proves a red case is read from the JSON
 * report, and that the container holds: no network, no write outside /tmp and
 * the report dir, an infinite loop killed at the timeout, a fork bomb stopped
 * by the pids limit, a huge output capped. And that nothing it runs can fill
 * the host's disk: the report dir and the install are tmpfs of bounded size.
 *
 * Skipped ONLY without a Docker daemon, and never in CI: there the file fails
 * instead (`CI` is set by GitHub Actions, whose ubuntu runners have Docker).
 * The image is pulled on first use (`RELEVO_RUNNER_IMAGE` overrides it). The
 * deps phase trusts `NODE_EXTRA_CA_CERTS` when the host sets one (an egress
 * proxy that re-terminates TLS).
 */

import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { loadDeskConfig, resolveCommand } from "../../src/desk/config.js";
import type { ProposalRequest } from "../../src/desk/intake-checks.js";
import { redEvidence } from "../../src/desk/intake-red.js";
import type { RunResult } from "../../src/desk/ports.js";
import { DockerRunner } from "../../src/desk/runner/docker-runner.js";
import { SpawnExecPort, type ExecOptions, type ExecPort } from "../../src/desk/runner/exec.js";
import { OUTPUT_TRUNCATED } from "../../src/desk/runner/result.js";

const IMAGE =
  process.env.RELEVO_RUNNER_IMAGE ??
  "node:22-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070";
const FIXTURE = "tests/integration/fixtures/docker-runner";

const docker = spawnSync("docker", ["info"], { stdio: "ignore" }).status === 0;
if (!docker && process.env.CI !== undefined) {
  throw new Error("CI must run the Docker runner tests, and there is no Docker daemon");
}
if (!docker) console.warn("SKIPPED: tests/integration/docker-runner.test.ts (no Docker daemon)");

const FILES: Record<string, string> = {
  "tests/red.test.ts": `import { describe, expect, it } from "vitest";
describe("m", () => {
  it("passes", () => { expect(1 + 1).toBe(2); });
  it("fails", () => { expect(1 + 1).toBe(3); });
});
`,
  "tests/net.test.ts": `import { connect } from "node:net";
import { lookup } from "node:dns/promises";
import { expect, it } from "vitest";
const dial = () => new Promise((done) => {
  const s = connect(53, "1.1.1.1");
  s.on("connect", () => { s.destroy(); done("connected"); });
  s.on("error", (e) => done(e.code));
});
it("reaches no address", async () => { expect(await dial()).toBe("ENETUNREACH"); });
it("resolves no name", async () => {
  await expect(lookup("registry.npmjs.org")).rejects.toThrow();
});
`,
  "tests/write.test.ts": `import { writeFileSync } from "node:fs";
import { expect, it } from "vitest";
const code = (path) => { try { writeFileSync(path, "x"); return "written"; } catch (e) { return e.code; } };
it("writes nowhere but /tmp", () => {
  expect(code("/work/x")).toBe("EROFS");
  expect(code("/work/tests/red.test.ts")).toBe("EROFS");
  expect(code("/work/node_modules/x")).toBe("EROFS");
  expect(code("/etc/x")).toBe("EROFS");
  expect(code("/x")).toBe("EROFS");
  expect(code("/tmp/x")).toBe("written");
});
`,
  "tests/loop.test.ts": `import { it } from "vitest";
it("never ends", () => { for (;;) { /* spin */ } });
`,
  "tests/fork.test.ts": `import { spawn } from "node:child_process";
import { expect, it } from "vitest";
it("cannot fork past the pids limit", async () => {
  const kids = [];
  let refused = 0;
  for (let i = 0; i < 400; i++) {
    try {
      const kid = spawn("sleep", ["30"]);
      kid.on("error", () => { refused++; });
      kids.push(kid);
    } catch { refused++; }
  }
  await new Promise((done) => setTimeout(done, 1000));
  for (const kid of kids) kid.kill("SIGKILL");
  console.log("refused", refused);
  expect(refused).toBeGreaterThan(0);
});
`,
  // Straight to the worker's fd 1, the docker exec's pipe: no reporter in
  // between. The pipe is non-blocking, so a full one is retried.
  "tests/noise.test.ts": `import { writeSync } from "node:fs";
import { it } from "vitest";
const out = (text) => {
  let rest = Buffer.from(text);
  while (rest.length > 0) {
    try { rest = rest.subarray(writeSync(1, rest)); } catch (e) { if (e.code !== "EAGAIN") throw e; }
  }
};
it("prints megabytes", () => {
  for (let i = 0; i < 64; i++) out("y".repeat(64 * 1024));
});
`,
  // As much as the report dir takes, up to 64 MiB, then frees it for the report.
  "tests/fill.test.ts": `import { closeSync, openSync, unlinkSync, writeSync } from "node:fs";
import { expect, it } from "vitest";
it("cannot fill the report dir", () => {
  const fd = openSync("/report/junk", "w");
  const mib = Buffer.alloc(1024 * 1024, 1);
  let written = 0;
  let code = "none";
  try { while (written < 64) { writeSync(fd, mib); written++; } } catch (e) { code = e.code; }
  closeSync(fd);
  unlinkSync("/report/junk");
  expect(code).toBe("ENOSPC");
  expect(written).toBeLessThanOrEqual(16);
});
`,
  // vitest writes its report through the link; the desk must not read it.
  "tests/link.test.ts": `import { symlinkSync, writeFileSync } from "node:fs";
import { it } from "vitest";
it("points the report at /tmp", () => {
  writeFileSync("/tmp/elsewhere.json", "{}");
  symlinkSync("/tmp/elsewhere.json", "/report/report.json");
});
`,
};

/**
 * Records every docker argv, so a test can find the name it gave. `before`
 * runs once, before the first docker call it matches: what the daemon does
 * to a container between two of the runner's steps.
 */
class Spy implements ExecPort {
  readonly calls: string[][] = [];
  readonly #real = new SpawnExecPort();
  before: { when: (args: readonly string[]) => boolean; run: (args: readonly string[]) => void } | null = null;
  exec(file: string, args: readonly string[], options: ExecOptions) {
    if (file === "docker") this.calls.push([...args]);
    if (file === "docker" && this.before?.when(args) === true) {
      const { run } = this.before;
      this.before = null;
      run(args);
    }
    return this.#real.exec(file, args, options);
  }
  lastRunName(prefix = "relevo-run-"): string {
    const names = this.calls.filter((a) => a[0] === "run").map((a) => a[a.indexOf("--name") + 1] ?? "");
    return names.filter((n) => n.startsWith(prefix)).at(-1) ?? "";
  }
}

let root: string;
let commit: string;
const spy = new Spy();

function git(cwd: string, ...args: string[]): string {
  const flags = ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"];
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  return execFileSync("git", [...flags, ...args], { cwd, env, encoding: "utf8" }).trim();
}

function runner(extra: Record<string, unknown> = {}): DockerRunner {
  const uid = process.getuid?.() ?? 1000;
  const gid = process.getgid?.() ?? 1000;
  const ca = process.env.NODE_EXTRA_CA_CERTS;
  return new DockerRunner({
    image: IMAGE,
    cloneDir: join(root, "clone"),
    cacheDir: join(root, "cache"),
    workDir: join(root, "work"),
    user: uid === 0 ? "1000:1000" : `${uid}:${gid}`,
    timeoutMs: 120_000,
    ...(ca === undefined ? {} : { depsCaFile: ca }),
    hostEnv: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? root },
    ...extra,
  }, spy);
}

const vitest = (path: string) => ({
  repo: "o/r", commit, command: "vitest-one", argv: ["npx", "vitest", "run", path],
});
const ran = (r: RunResult) => r.cases.map((c) => `${c.title}:${c.status}`);
const gone = (name: string): boolean =>
  spawnSync("docker", ["inspect", name], { stdio: "ignore" }).status !== 0;

beforeAll(() => {
  if (!docker) return;
  root = mkdtempSync(join(tmpdir(), "desk-docker-"));
  const clone = join(root, "clone");
  mkdirSync(join(clone, "tests"), { recursive: true });
  mkdirSync(join(root, "work"));
  for (const f of ["package.json", "package-lock.json"]) copyFileSync(join(FIXTURE, f), join(clone, f));
  for (const [path, content] of Object.entries(FILES)) writeFileSync(join(clone, path), content);
  git(clone, "init", "-q", "-b", "main");
  git(clone, "add", "-A");
  git(clone, "commit", "-q", "-m", "fixture");
  commit = git(clone, "rev-parse", "HEAD");
});
afterAll(() => {
  if (root !== undefined) rmSync(root, { recursive: true, force: true });
});

describe.skipIf(!docker)("DockerRunner on a real Docker daemon", () => {
  it("installs from the lockfile, then reads a red case as failed from the report", async () => {
    const r = await runner().run(vitest("tests/red.test.ts"));
    expect(r.exitCode).toBe(1);
    expect(r.loadError).toBe(false);
    expect(r.root).toBe("/work");
    expect(ran(r)).toEqual(["passes:passed", "fails:failed"]);
    expect(r.cases.every((c) => c.file === "tests/red.test.ts")).toBe(true);
    expect(r.output).toContain("expected 2 to be 3");
    expect(gone(spy.lastRunName())).toBe(true);
  }, 300_000);

  it("gives intake its red evidence with relief's own command template", async () => {
    const config = { ...loadDeskConfig("desk.config.json"), repo: "o/r" };
    const proposal = {
      unit_commit: commit,
      red_test: { path: "tests/red.test.ts", test_id: "m > fails", cmd: "vitest-one" },
    } as unknown as ProposalRequest;
    expect(resolveCommand(config.commands["vitest-one"] ?? [], "p", "t")[0]).toBe("npx");
    const red = await redEvidence(proposal, runner(), config);
    expect(red).toMatchObject({ failure_hash: expect.stringMatching(/^[0-9a-f]{64}$/) });
  }, 120_000);

  it("runs with no network: no address, no name", async () => {
    const r = await runner().run(vitest("tests/net.test.ts"));
    expect(ran(r)).toEqual(["reaches no address:passed", "resolves no name:passed"]);
  }, 60_000);

  it("cannot write outside /tmp and the report dir", async () => {
    const r = await runner().run(vitest("tests/write.test.ts"));
    expect(ran(r)).toEqual(["writes nowhere but /tmp:passed"]);
  }, 60_000);

  it("kills an infinite loop at the timeout: no exit code, container gone", async () => {
    const started = Date.now();
    const r = await runner({ timeoutMs: 8_000 }).run(vitest("tests/loop.test.ts"));
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toContain("timed out after 8000 ms");
    expect(Date.now() - started).toBeLessThan(40_000);
    expect(gone(spy.lastRunName())).toBe(true);
  }, 60_000);

  it("contains a fork bomb with the pids limit: the run ends, the runner's", async () => {
    const r = await runner({ pidsLimit: 128 }).run(vitest("tests/fork.test.ts"));
    // A refused fork is a runner limit hit, never the agent's verdict.
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toContain("a runner limit was hit during the run: pids");
    expect(gone(spy.lastRunName())).toBe(true);
  }, 60_000);

  it("caps a huge output and still reads the report", async () => {
    const max = 64 * 1024;
    const r = await runner({ maxOutputBytes: max }).run(vitest("tests/noise.test.ts"));
    expect(r.output.endsWith(OUTPUT_TRUNCATED(max))).toBe(true);
    expect(Buffer.byteLength(r.output)).toBeLessThanOrEqual(max + 64);
    expect(ran(r)).toEqual(["prints megabytes:passed"]);
  }, 60_000);

  it("cannot fill the host's disk through the report dir: a tmpfs of reportTmpfsSize", async () => {
    const r = await runner().run(vitest("tests/fill.test.ts"));
    expect(ran(r)).toEqual(["cannot fill the report dir:passed"]);
    expect(gone(spy.lastRunName())).toBe(true);
  }, 60_000);

  it("never reads a report through a symlink", async () => {
    const r = await runner().run(vitest("tests/link.test.ts"));
    expect(r.exitCode).toBe(0);
    expect(r).toMatchObject({ loadError: true, cases: [] });
  }, 60_000);

  it("blames the runner when the container is removed after a red test step", async () => {
    spy.before = {
      when: (args) => args[0] === "inspect",
      run: (args) => { spawnSync("docker", ["rm", "--force", args.at(-1) ?? ""], { stdio: "ignore" }); },
    };
    const r = await runner().run(vitest("tests/red.test.ts"));
    expect(spy.before).toBeNull();
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toContain("not running after the test step");
  }, 120_000);

  it("blames the runner when the container stops before its report is read", async () => {
    spy.before = {
      when: (args) => args[0] === "exec" && args.includes("/report/report.json"),
      run: (args) => { spawnSync("docker", ["kill", args[1] ?? ""], { stdio: "ignore" }); },
    };
    const r = await runner().run(vitest("tests/red.test.ts"));
    expect(spy.before).toBeNull();
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toMatch(/could not read the report \(exit 1\)[\s\S]*is not running/);
    expect(gone(spy.lastRunName())).toBe(true);
  }, 120_000);

  it("blames the runner when the daemon refuses the test exec of a paused container", async () => {
    const docker = (...args: string[]) => { spawnSync("docker", args, { stdio: "ignore" }); };
    spy.before = {
      when: (args) => args[0] === "exec" && args.some((a) => a.startsWith("--outputFile.json=")),
      run: (args) => {
        docker("pause", args[1] ?? "");
        // Unpaused before the next step: the refusal was transient.
        spy.before = { when: (a) => a[0] === "inspect", run: (a) => docker("unpause", a.at(-1) ?? "") };
      },
    };
    const r = await runner().run(vitest("tests/red.test.ts"));
    expect(spy.before).toBeNull();
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toMatch(/is paused[\s\S]*no start marker of this run/);
    expect(gone(spy.lastRunName())).toBe(true);
  }, 120_000);

  it.each([
    ["depsTmpfsSize", { depsTmpfsSize: "8m" }],
    ["depsMaxFiles", { depsMaxFiles: 1_000 }],
  ])("installs into a bounded tmpfs: over %s is a runner fault, nothing cached", async (_, bound) => {
    const cacheDir = mkdtempSync(join(root, "cache-small-"));
    const r = await runner({ cacheDir, ...bound }).run(vitest("tests/red.test.ts"));
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toMatch(/npm ci failed \(exit [1-9]/);
    // npm either fails on ENOSPC, or warns and exits 0, and the full check fails.
    expect(r.output).toMatch(/ENOSPC|the install filled depsTmpfsSize or depsMaxFiles/);
    expect(readdirSync(cacheDir)).toEqual([]);
    expect(gone(spy.lastRunName("relevo-deps-"))).toBe(true);
  }, 300_000);
});
