import { execFileSync } from "node:child_process";
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync,
  utimesSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { cacheKey } from "../../../src/desk/runner/deps.js";
import { LAUNCHER, STARTED_FILE } from "../../../src/desk/runner/docker-args.js";
import { DockerRunner } from "../../../src/desk/runner/docker-runner.js";
import { OUTPUT_TRUNCATED } from "../../../src/desk/runner/result.js";
import { FakeDocker, OK } from "./fake-docker.js";

const nameOf = FakeDocker.nameOf;

const IMAGE = `node:22-slim@sha256:${"c".repeat(64)}`;
const LOCK = '{"lockfileVersion":3}';
const PKG = "{}";
const ARGV = ["npx", "vitest", "run", "tests/a.test.ts", "-t", "^m > fails$"];
const REPORT = {
  testResults: [{
    name: "/work/tests/a.test.ts",
    status: "failed",
    message: "",
    assertionResults: [
      { ancestorTitles: ["m"], title: "passes", status: "passed" },
      { ancestorTitles: ["m"], title: "fails", status: "failed" },
    ],
  }],
};

let root: string;
let clone: string;
const sha: Record<string, string> = {};

function git(...args: string[]): string {
  const flags = ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"];
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  return execFileSync("git", [...flags, ...args], { cwd: clone, env, encoding: "utf8" }).trim();
}

function commit(name: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(clone, path, ".."), { recursive: true });
    writeFileSync(join(clone, path), content);
  }
  git("add", "-A");
  git("commit", "-q", "--allow-empty", "-m", name);
  sha[name] = git("rev-parse", "HEAD");
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "desk-runner-"));
  clone = join(root, "clone");
  mkdirSync(clone);
  git("init", "-q", "-b", "main");
  commit("nolock", { "package.json": "{}", "tests/a.test.ts": "" });
  commit("ok", { "package-lock.json": LOCK });
  commit("otherlock", { "package-lock.json": '{"lockfileVersion":3,"x":1}' });
  symlinkSync("/etc", join(clone, "node_modules"));
  commit("symlinked", {});
  git("rm", "-q", "node_modules", "package-lock.json");
  symlinkSync("/etc/passwd", join(clone, "package-lock.json"), "file");
  git("add", "-A");
  git("commit", "-q", "-m", "locklink");
  sha.locklink = git("rev-parse", "HEAD");
  // On top of "ok": one blob of 1 MiB, or 300 files of one byte (a block each on disk).
  git("checkout", "-q", "--detach", sha.ok ?? "");
  commit("big", { "big.bin": "x".repeat(1024 * 1024) });
  git("checkout", "-q", "--detach", sha.ok ?? "");
  commit("many", Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`m/${i}.txt`, "x"])));
  git("checkout", "-q", "--detach", sha.ok ?? "");
  commit("crlf", { ".gitattributes": "* text eol=crlf\n", "half.txt": "x\n".repeat(300 * 1024) });
  git("checkout", "-q", "--detach", sha.ok ?? "");
  commit("ident", { ".gitattributes": "*.txt ident\n", "id.txt": "$Id$\n" });
  git("checkout", "-q", "--detach", sha.ok ?? "");
  commit("lf", { "lf.txt": "a\nb\n" });
  git("checkout", "-q", "--detach", sha.ok ?? "");
  commit("otherpkg", { "package.json": '{"dependencies":{"extra":"1.0.0"}}' });
  git("checkout", "-q", "--detach", sha.ok ?? "");
  commit("repro", { "tests/a.test.ts": "repro side", "tests/r.test.ts": "new repro", "src/x.ts": "not overlaid" });
  git("checkout", "-q", "main");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

let fake: FakeDocker;
let runner: DockerRunner;
let work: string;
let cache: string;

beforeEach(() => {
  work = mkdtempSync(join(root, "work-"));
  cache = mkdtempSync(join(root, "cache-"));
  fake = new FakeDocker(mkdtempSync(join(root, "docker-")));
  fake.onRun = (reportDir) => {
    writeFileSync(join(reportDir, "report.json"), JSON.stringify(REPORT));
    return { ...OK, exitCode: 1, output: "FAIL m > fails" };
  };
  runner = new DockerRunner({
    image: IMAGE, cloneDir: clone, cacheDir: cache, workDir: work,
    user: "1000:1000", timeoutMs: 5_000, maxOutputBytes: 4096,
    hostEnv: { PATH: process.env.PATH ?? "" },
  }, fake);
});

const request = (commitName: string) => ({
  repo: "o/r", commit: sha[commitName] ?? "", command: "vitest-one", argv: ARGV,
});
const worktrees = (): string[] => git("worktree", "list", "--porcelain")
  .split("\n").filter((l) => l.startsWith("worktree "));

describe("DockerRunner", () => {
  it("copies the overlay's files from its commit over the checkout before the run, and nothing else (RELE-53)", async () => {
    let seen: Record<string, string | null> = {};
    fake.onRun = (reportDir) => {
      const checkout = fake.testContainers().at(-1)?.args
        .map((a) => /^type=bind,src=([^,]+),dst=\/work,/.exec(a)?.[1]).find((m) => m !== undefined) ?? "";
      const read = (p: string) => (existsSync(join(checkout, p)) ? readFileSync(join(checkout, p), "utf8") : null);
      seen = { a: read("tests/a.test.ts"), r: read("tests/r.test.ts"), x: read("src/x.ts") };
      writeFileSync(join(reportDir, "report.json"), JSON.stringify(REPORT));
      return { ...OK, exitCode: 1 };
    };
    const overlay = { commit: sha.repro ?? "", paths: ["tests/a.test.ts", "tests/r.test.ts"] };
    const r = await runner.run({ ...request("ok"), overlay });
    expect(r.exitCode).toBe(1);
    expect(seen).toEqual({ a: "repro side", r: "new repro", x: null });
  });

  it("an overlay path its commit does not have: lost, the runner's, and no test step", async () => {
    const r = await runner.run({ ...request("ok"), overlay: { commit: sha.repro ?? "", paths: ["tests/missing.test.ts"] } });
    expect(r).toMatchObject({ exitCode: null, loadError: true });
    expect(r.output).toMatch(/overlay failed/);
    expect(fake.docker("test")).toHaveLength(0);
    expect(readdirSync(work)).toEqual([]);
  });

  it("an overlay that is not valid (a path out of the work tree) never reaches git", async () => {
    const r = await runner.run({ ...request("ok"), overlay: { commit: sha.repro ?? "", paths: ["../outside"] } });
    expect(r).toMatchObject({ exitCode: null, loadError: true });
    expect(r.output).toMatch(/overlay is not valid/);
    expect(fake.calls).toEqual([]);
  });

  it("reads a red case from the JSON report, rooted at /work", async () => {
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: 1, loadError: false, root: "/work" });
    expect(r.output).toBe("FAIL m > fails");
    expect(r.cases).toEqual([
      { file: "tests/a.test.ts", ancestorTitles: ["m"], title: "passes", status: "passed" },
      { file: "tests/a.test.ts", ancestorTitles: ["m"], title: "fails", status: "failed" },
    ]);
  });

  it("runs the command argv through the start launcher in the container it started, never a shell", async () => {
    await runner.run(request("ok"));
    const [test] = fake.docker("test");
    expect(test?.args.slice(0, 8 + ARGV.length)).toEqual([
      "exec", nameOf(fake.testContainers()[0]), "node", "-e", LAUNCHER, "--", STARTED_FILE,
      expect.stringMatching(/^[0-9a-f]{32}$/), ...ARGV,
    ]);
    expect(fake.calls.map((c) => c.file).every((f) => f === "git" || f === "docker")).toBe(true);
  });

  it("removes both containers after the run, with their tmpfs", async () => {
    await runner.run(request("ok"));
    const started = fake.docker("start").map(nameOf);
    expect(started).toEqual([expect.stringMatching(/^relevo-deps-/), expect.stringMatching(/^relevo-run-/)]);
    expect(fake.docker("removed").map((c) => c.args)).toEqual(started.map((n) => ["rm", "--force", n]));
  });

  it("removes the worktree and the run dir after the run", async () => {
    await runner.run(request("ok"));
    expect(worktrees()).toHaveLength(1);
    expect(readdirSync(work)).toEqual([]);
  });

  it("installs once per lockfile and mounts the entry read-only", async () => {
    await runner.run(request("ok"));
    await runner.run(request("ok"));
    expect(fake.docker("deps")).toHaveLength(1);
    await runner.run(request("otherlock"));
    expect(fake.docker("deps")).toHaveLength(2);
    const entries = readdirSync(cache).filter((e) => !e.startsWith("."));
    expect(entries).toHaveLength(2);
    const mount = fake.testContainers()[0]?.args.find((a) => a.includes("dst=/work/node_modules"));
    expect(mount).toBe(`type=bind,src=${cache}/${entries.find((e) =>
      mount?.includes(e))}/node_modules,dst=/work/node_modules,readonly`);
    for (const dir of [".vite", ".vite-temp", ".vitest-cache"]) {
      expect(existsSync(join(cache, entries[0] ?? "", "node_modules", dir))).toBe(true);
    }
  });

  it("publishes no cache entry when npm ci fails, and blames the runner", async () => {
    fake.onDeps = () => ({ ...OK, exitCode: 1, output: "npm ERR! 404" });
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toContain("npm ERR! 404");
    expect(readdirSync(cache)).toEqual([]);
    expect(fake.docker("test")).toHaveLength(0);
  });

  it("bounds the whole deps phase by depsTimeoutMs: the start's time comes off the steps", async () => {
    fake.onStart = async (args) => {
      if (!FakeDocker.isTestContainer(args)) await new Promise((done) => setTimeout(done, 300));
      return OK;
    };
    const slow = new DockerRunner({
      image: IMAGE, cloneDir: clone, cacheDir: cache, workDir: work, user: "1000:1000",
      depsTimeoutMs: 10_000, hostEnv: { PATH: process.env.PATH ?? "" },
    }, fake);
    await slow.run(request("ok"));
    const steps = fake.calls.filter((c) => c.args[0] === "exec" && nameOf(c).startsWith("relevo-deps-"));
    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps) expect(step.options.timeoutMs).toBeLessThanOrEqual(9_750);
  });

  it("removes the deps container when npm ci times out", async () => {
    fake.onDeps = () => ({ ...OK, exitCode: null, timedOut: true });
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: null, loadError: true });
    expect(r.output).toMatch(/npm ci failed \(timed out/);
    const deps = nameOf(fake.docker("start")[0]);
    expect(deps).toMatch(/^relevo-deps-/);
    expect(fake.docker("removed").map((c) => c.args)).toContainEqual(["rm", "--force", deps]);
    expect(readdirSync(cache)).toEqual([]);
  });

  it("publishes nothing when npm ci leaves node_modules as a symlink", async () => {
    const elsewhere = mkdtempSync(join(root, "elsewhere-"));
    fake.onDeps = (dir) => {
      symlinkSync(elsewhere, join(dir, "node_modules"));
      return OK;
    };
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: null, loadError: true });
    expect(r.output).toContain("left no node_modules directory");
    expect(readdirSync(cache)).toEqual([]);
    expect(readdirSync(elsewhere)).toEqual([]);
    expect(fake.docker("test")).toHaveLength(0);
  });

  it("refuses a new lockfile once the cache holds maxCacheEntries", async () => {
    const full = new DockerRunner({
      image: IMAGE, cloneDir: clone, cacheDir: cache, workDir: work, user: "1000:1000",
      maxCacheEntries: 1, hostEnv: { PATH: process.env.PATH ?? "" },
    }, fake);
    expect((await full.run(request("ok"))).exitCode).toBe(1);
    expect(fake.docker("deps")).toHaveLength(1);
    const r = await full.run(request("otherlock"));
    expect(r).toMatchObject({ exitCode: null, loadError: true });
    expect(r.output).toContain("maxCacheEntries");
    expect(fake.docker("deps")).toHaveLength(1);
    expect((await full.run(request("ok"))).exitCode).toBe(1);
  });

  it.each([
    ["one big blob", "big"],
    ["many small files", "many"],
    ["600 KiB of text a .gitattributes can turn to CRLF, counted twice", "crlf"],
  ])("refuses a commit whose checkout is over maxCheckoutBytes (%s), before any checkout", async (_, name) => {
    const small = new DockerRunner({
      image: IMAGE, cloneDir: clone, cacheDir: cache, workDir: work, user: "1000:1000",
      maxCheckoutBytes: 1024 * 1024, hostEnv: { PATH: process.env.PATH ?? "" },
    }, fake);
    const fits = await small.run(request("ok"));
    expect(fits.exitCode).toBe(1);
    fake.calls.length = 0;
    const r = await small.run(request(name));
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toMatch(/over maxCheckoutBytes \(1048576\)/);
    expect(fake.calls.filter((c) => c.args[0] === "worktree" && c.args[1] === "add")).toEqual([]);
    expect(fake.docker("start")).toEqual([]);
  });

  it("checks the commit out with its in-tree ident attribute off: the bytes are the blob's", async () => {
    let content = "";
    fake.onRun = () => {
      const mount = fake.testContainers()[0]?.args.find((a) => a.endsWith(",dst=/work,readonly")) ?? "";
      content = readFileSync(join(/src=([^,]+)/.exec(mount)?.[1] ?? "", "id.txt"), "utf8");
      return { ...OK, exitCode: 1 };
    };
    await runner.run(request("ident"));
    expect(content).toBe("$Id$\n");
  });

  it("turns a container that does not start into a runner fault, and still removes it", async () => {
    fake.onStart = (args) => (FakeDocker.isTestContainer(args) ? { ...OK, exitCode: 125, output: "no such image" } : OK);
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toContain("no such image");
    expect(fake.docker("test")).toHaveLength(0);
    expect(fake.docker("removed").map((c) => c.args)).toContainEqual(["rm", "--force", nameOf(fake.testContainers()[0])]);
  });

  it("uses the entry of a run that published the same lockfile first", async () => {
    const entry = join(cache, cacheKey(IMAGE, Buffer.from(LOCK), Buffer.from(PKG)));
    fake.onDeps = (dir) => {
      mkdirSync(join(dir, "node_modules"));
      mkdirSync(join(entry, "node_modules"), { recursive: true });
      return OK;
    };
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: 1, loadError: false });
    expect(readdirSync(cache)).toEqual([basename(entry)]);
  });

  it("faults when the entry cannot be published and no one else did", async () => {
    const entry = join(cache, cacheKey(IMAGE, Buffer.from(LOCK), Buffer.from(PKG)));
    fake.onDeps = (dir) => {
      mkdirSync(join(dir, "node_modules"));
      writeFileSync(entry, "not a directory");
      return OK;
    };
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: null, loadError: true });
    expect(fake.docker("test")).toHaveLength(0);
  });

  it("refuses a commit without a lockfile as a runner fault", async () => {
    const r = await runner.run(request("nolock"));
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toMatch(/package-lock\.json/);
    expect(fake.docker("deps")).toHaveLength(0);
    expect(worktrees()).toHaveLength(1);
  });

  it("never follows a lockfile symlinked out of the checkout", async () => {
    const r = await runner.run(request("locklink"));
    expect(r).toMatchObject({ exitCode: null, loadError: true });
    expect(fake.docker("deps")).toHaveLength(0);
  });

  it("refuses a commit that carries its own node_modules", async () => {
    const r = await runner.run(request("symlinked"));
    expect(r).toMatchObject({ exitCode: null, loadError: true });
    expect(fake.docker("test")).toHaveLength(0);
    expect(worktrees()).toHaveLength(1);
  });

  it("refuses a commit that is not a full SHA without running anything", async () => {
    const r = await runner.run({ ...request("ok"), commit: "--upload-pack=x" });
    expect(r).toMatchObject({ exitCode: null, loadError: true });
    expect(fake.calls).toEqual([]);
  });

  it("kills the container it named when the run times out", async () => {
    fake.onRun = () => ({ ...OK, exitCode: null, timedOut: true, output: "loop" });
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toMatch(/timed out after 5000 ms/);
    const named = nameOf(fake.testContainers()[0]);
    expect(named).toMatch(/^relevo-run-[0-9a-f-]{36}$/);
    expect(nameOf(fake.docker("test")[0])).toBe(named);
    expect(fake.docker("removed").map((c) => c.args)).toContainEqual(["rm", "--force", named]);
  });

  it("a run whose caller already stopped waiting runs nothing: a runner fault (RELE-22)", async () => {
    const r = await runner.run({ ...request("ok"), signal: AbortSignal.abort() });
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(fake.calls).toEqual([]);
  });

  it("the caller's signal reaches the test step, which it stops (RELE-22)", async () => {
    const signal = new AbortController().signal;
    await runner.run({ ...request("ok"), signal });
    expect(fake.docker("test")[0]?.options.signal).toBe(signal);
  });

  it("a signal that fires during the install starts no test container; the install still ends (RELE-22)", async () => {
    const controller = new AbortController();
    const install = fake.onDeps;
    fake.onDeps = (dir) => {
      controller.abort();
      return install(dir);
    };
    const r = await runner.run({ ...request("ok"), signal: controller.signal });
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toMatch(/cancelled/);
    expect(fake.docker("deps")).toHaveLength(1);
    expect(fake.testContainers()).toEqual([]);
  });

  it("a signal that fires during the checkout starts no install (RELE-22)", async () => {
    const controller = new AbortController();
    const exec = fake.exec.bind(fake);
    fake.exec = async (file, args, options) => {
      const r = await exec(file, args, options);
      if (file === "git" && args[0] === "worktree" && args[1] === "add") controller.abort();
      return r;
    };
    const r = await runner.run({ ...request("ok"), signal: controller.signal });
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toMatch(/cancelled/);
    expect(fake.docker("start")).toEqual([]);
  });

  it("a signal that fires during the test step reads no report; the container is still removed (RELE-22)", async () => {
    const controller = new AbortController();
    let reads = 0;
    fake.onInspect = (real) => {
      reads += 1;
      return real;
    };
    fake.onReport = (real) => {
      reads += 1;
      return real;
    };
    fake.onRun = (dir) => {
      writeFileSync(join(dir, "report.json"), JSON.stringify(REPORT));
      controller.abort();
      return { ...OK, exitCode: 1, output: "FAIL m > fails" };
    };
    const r = await runner.run({ ...request("ok"), signal: controller.signal });
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toMatch(/cancelled/);
    expect(reads).toBe(0);
    const named = nameOf(fake.testContainers()[0]);
    expect(fake.docker("removed").map((c) => c.args)).toContainEqual(["rm", "--force", named]);
  });

  it("the caller's signal reaches the report reads after the test step (RELE-22)", async () => {
    const signal = new AbortController().signal;
    await runner.run({ ...request("ok"), signal });
    const named = nameOf(fake.testContainers()[0]);
    const after = fake.calls.filter((c) => c.args.includes(named) && ["inspect", "exec"].includes(c.args[0] ?? "") && !FakeDocker.isTest(c.args));
    expect(after).toHaveLength(2);
    expect(after.every((c) => c.options.signal === signal)).toBe(true);
    expect(fake.docker("removed").every((c) => c.options.signal === undefined)).toBe(true);
  });

  it("marks output cut at the cap", async () => {
    fake.onRun = (dir) => {
      writeFileSync(join(dir, "report.json"), JSON.stringify(REPORT));
      return { ...OK, exitCode: 1, output: "x".repeat(4096), truncated: true };
    };
    const r = await runner.run(request("ok"));
    expect(r.output).toBe(`${"x".repeat(4096)}${OUTPUT_TRUNCATED(4096)}`);
    expect(r.cases).toHaveLength(2);
  });

  it.each([125, 126, 127, 137])("reads docker's own exit %i as a lost run, whatever the report says",
    async (code) => {
      fake.onRun = (dir) => {
        writeFileSync(join(dir, "report.json"), JSON.stringify(REPORT));
        return { ...OK, exitCode: code };
      };
      const r = await runner.run(request("ok"));
      expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    });

  it("reads a missing report as a load error with the exit code it saw, once the program started", async () => {
    let started = false;
    fake.onRun = (dir) => {
      started = existsSync(join(dir, ".relevo-started"));
      return { ...OK, exitCode: 1, output: "Startup Error" };
    };
    const r = await runner.run(request("ok"));
    expect(started).toBe(true);
    expect(r).toMatchObject({ exitCode: 1, loadError: true, cases: [] });
  });

  it("blames the runner, not the agent, when the daemon refuses the test exec: no start marker", async () => {
    fake.refuseTest = {
      ...OK, exitCode: 1, output: "Error response from daemon: Container x is paused, unpause the container before exec",
    };
    const r = await runner.run(request("ok"));
    expect(fake.calls.filter((c) => c.args[0] === "inspect")).toHaveLength(1);
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toMatch(/is paused[\s\S]*no start marker of this run/);
  });

  it.each([
    ["removed", (marker: string) => unlinkSync(marker)],
    ["rewrote", (marker: string) => writeFileSync(marker, "f".repeat(32))],
  ])("blames the runner when the program %s the start marker: never a verdict on the agent", async (_, touch) => {
    fake.onRun = (dir) => {
      writeFileSync(join(dir, "report.json"), JSON.stringify(REPORT));
      touch(join(dir, ".relevo-started"));
      return { ...OK, exitCode: 1 };
    };
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toMatch(/no start marker of this run/);
  });

  it("gives every run its own nonce", async () => {
    await runner.run(request("ok"));
    await runner.run(request("ok"));
    const nonces = fake.docker("test").map((c) => c.args[7]);
    expect(nonces).toHaveLength(2);
    expect(nonces.every((n) => /^[0-9a-f]{32}$/.test(n ?? ""))).toBe(true);
    expect(nonces[0]).not.toBe(nonces[1]);
  });

  it("blames the runner, not the agent, when the container is gone after the test step", async () => {
    fake.onRun = (dir) => {
      writeFileSync(join(dir, "report.json"), JSON.stringify(REPORT));
      fake.remove(nameOf(fake.testContainers()[0]));
      return { ...OK, exitCode: 1, output: "Error response from daemon: No such container" };
    };
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toMatch(/not running after the test step/);
  });

  // Each case alone: the other two keep the "true" of a running container.
  it.each([
    ["says it stopped", { output: "false\n" }],
    ["fails", { exitCode: 1 }],
    ["times out", { timedOut: true }],
  ])("blames the runner when docker inspect %s after the test step", async (_, change) => {
    fake.onInspect = (real) => ({ ...real, ...change });
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toMatch(/not running after the test step/);
  });

  it("blames the runner when docker cannot run the report reader", async () => {
    fake.onReport = () => ({
      ...OK, exitCode: 1, output: "Error response from daemon: container x is not running",
    });
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toContain("FAIL m > fails");
    expect(r.output).toMatch(/could not read the report/);
  });

  it.each([
    ["exits non-zero", { exitCode: 1 }],
    ["is truncated", { truncated: true }],
    ["times out", { timedOut: true }],
    ["cannot start", { error: "spawn docker ENOENT" }],
  ])("never uses a whole, framed report when its reader %s: a runner fault", async (_, change) => {
    fake.onReport = (real) => ({ ...real, ...change });
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
  });

  it.each([
    ["no frame", (real: { output: string }) => real.output.slice(real.output.indexOf("\n") + 1)],
    ["a cut payload", (real: { output: string }) => real.output.slice(0, -1)],
    ["a payload after missing", () => `relevo-report:missing\n${JSON.stringify(REPORT)}`],
  ])("reads a reader answer with %s as a runner fault", async (_, output) => {
    fake.onReport = (real) => ({ ...real, output: output(real) });
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
  });

  it.each([
    ["the memory limit killed a process", "memory"],
    ["the pids limit refused a fork", "pids"],
    ["a tmpfs filled up", "/report"],
  ])("blames the runner when %s during the run, whatever the agent's report says", async (_, hit) => {
    fake.onReport = (real) => ({ ...real, output: real.output.replace("relevo-limits:none", `relevo-limits:${hit}`) });
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toContain(`a runner limit was hit during the run: ${hit}`);
  });

  it("blames the runner when the heap limit its memory cap set killed a worker, with no kernel OOM kill",
    async () => {
      fake.onRun = (dir) => {
        writeFileSync(join(dir, "report.json"), JSON.stringify(REPORT));
        return {
          ...OK, exitCode: 1,
          output: "FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory\nnot ok 1",
        };
      };
      const r = await runner.run(request("ok"));
      expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
      expect(r.output).toContain("a runner limit left its trace in the run: Reached heap limit");
    });

  it("blames the runner when a failure message of the report carries ENOSPC, the tmpfs freed since", async () => {
    fake.onRun = (dir) => {
      const failed = { ...REPORT.testResults[0], assertionResults: [{
        ancestorTitles: ["m"], title: "fails", status: "failed",
        failureMessages: ["Error: ENOSPC: no space left on device, write"],
      }] };
      writeFileSync(join(dir, "report.json"), JSON.stringify({ testResults: [failed] }));
      return { ...OK, exitCode: 1, output: "not ok 1 - tests/a.test.ts > m > fails" };
    };
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toMatch(/left its trace in the run: ENOSPC: no space left on device/);
  });

  it("takes the trace the exec port saw in the whole stream, past the kept bytes", async () => {
    fake.onRun = (dir) => {
      writeFileSync(join(dir, "report.json"), JSON.stringify(REPORT));
      return { ...OK, exitCode: 1, output: "x".repeat(4096), truncated: true, watched: "Worker exited unexpectedly" };
    };
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toContain("left its trace in the run: Worker exited unexpectedly");
    expect(fake.docker("test")[0]?.options.watch).toBeInstanceOf(RegExp);
  });

  it("leaves a green run green when its output quotes a trace: a cap never turns red into green", async () => {
    fake.onRun = (dir) => {
      const green = { ...REPORT.testResults[0], status: "passed", assertionResults: [
        { ancestorTitles: ["m"], title: "passes", status: "passed" },
      ] };
      writeFileSync(join(dir, "report.json"), JSON.stringify({ testResults: [green] }));
      return { ...OK, exitCode: 0, output: "stderr | mocked: ENOSPC: no space left on device, write" };
    };
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: 0, loadError: false });
    expect(r.cases).toHaveLength(1);
  });

  it("installs again when package.json changes and the lockfile does not: the cache key holds both", async () => {
    await runner.run(request("ok"));
    await runner.run(request("otherpkg"));
    expect(fake.docker("deps")).toHaveLength(2);
    expect(readdirSync(cache).filter((e) => !e.startsWith("."))).toHaveLength(2);
  });

  it("hands npm manifests it can read (0644) whatever the desk's umask", async () => {
    const modes: number[] = [];
    fake.onDeps = (dir) => {
      const start = fake.docker("start")[0]?.args.find((a) => a.endsWith(",dst=/out")) ?? "";
      const out = /src=([^,]+)/.exec(start)?.[1] ?? "";
      for (const f of ["package.json", "package-lock.json"]) modes.push(statSync(join(out, f)).mode & 0o777);
      mkdirSync(join(dir, "node_modules", "vitest"), { recursive: true });
      return OK;
    };
    const old = process.umask(0o077);
    try {
      await runner.run(request("ok"));
    } finally {
      process.umask(old);
    }
    expect(modes).toEqual([0o644, 0o644]);
  });

  it("lets two concurrent installs past maxCacheEntries only once", async () => {
    const full = new DockerRunner({
      image: IMAGE, cloneDir: clone, cacheDir: cache, workDir: work, user: "1000:1000",
      maxCacheEntries: 1, hostEnv: { PATH: process.env.PATH ?? "" },
    }, fake);
    const both = await Promise.all([full.run(request("ok")), full.run(request("otherlock"))]);
    expect(both.map((r) => r.exitCode).sort()).toEqual([1, null]);
    expect(both.find((r) => r.exitCode === null)?.output).toContain("maxCacheEntries");
    expect(readdirSync(cache).filter((e) => !e.startsWith("."))).toHaveLength(1);
  });

  it("sweeps an install dir left past twice depsTimeoutMs, and leaves a recent one", async () => {
    const old = join(cache, ".tmp-crashed");
    const recent = join(cache, ".tmp-live");
    mkdirSync(join(old, "node_modules"), { recursive: true });
    mkdirSync(recent);
    const past = (Date.now() - 2 * 600_000 - 60_000) / 1000;
    utimesSync(old, past, past);
    await runner.run(request("ok"));
    expect(existsSync(old)).toBe(false);
    expect(existsSync(recent)).toBe(true);
  });

  it("checks out with the clone's core.autocrlf off: an LF file stays LF", async () => {
    let content = "";
    fake.onRun = () => {
      const mount = fake.testContainers()[0]?.args.find((a) => a.endsWith(",dst=/work,readonly")) ?? "";
      content = readFileSync(join(/src=([^,]+)/.exec(mount)?.[1] ?? "", "lf.txt"), "utf8");
      return { ...OK, exitCode: 1 };
    };
    git("config", "core.autocrlf", "true");
    try {
      await runner.run(request("lf"));
    } finally {
      git("config", "--unset", "core.autocrlf");
    }
    expect(content).toBe("a\nb\n");
  });

  it("runs no repository hook of the clone on checkout", async () => {
    const marker = join(root, "hook-ran");
    const hook = join(clone, ".git", "hooks", "post-checkout");
    writeFileSync(hook, `#!/bin/sh\ntouch '${marker}'\n`);
    chmodSync(hook, 0o755);
    try {
      expect((await runner.run(request("ok"))).exitCode).toBe(1);
    } finally {
      unlinkSync(hook);
    }
    expect(existsSync(marker)).toBe(false);
  });

  it("retries a container removal that failed once, and reports nothing", async () => {
    let failures = 1;
    fake.onRemove = () => (failures-- > 0 ? { ...OK, exitCode: 1, output: "Error response from daemon: busy" } : OK);
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: 1, loadError: false, output: "FAIL m > fails" });
    expect(r.retained).toBeUndefined();
    expect(fake.docker("removed")).toHaveLength(3);
  });

  it("reports a container it could not remove, without changing the run's verdict", async () => {
    fake.onRemove = (name) => (name.startsWith("relevo-run-")
      ? { ...OK, exitCode: 1, output: "Error response from daemon: device busy" }
      : OK);
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: 1, loadError: false });
    expect(r.cases).toHaveLength(2);
    const named = nameOf(fake.testContainers()[0]);
    // Told beside the output, never in it: intake hashes the output.
    expect(r.output).toBe("FAIL m > fails");
    expect(r.retained).toEqual([expect.stringContaining(`container ${named} was not removed: `)]);
    expect(r.retained?.[0]).toContain("device busy");
    expect(fake.docker("removed").filter((c) => c.args.at(-1) === named)).toHaveLength(2);
  });

  it("takes a container docker no longer has as removed, without a retry", async () => {
    fake.onRemove = (name) => ({ ...OK, exitCode: 1, output: `Error response from daemon: No such container: ${name}` });
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: 1, output: "FAIL m > fails" });
    expect(fake.docker("removed")).toHaveLength(2);
  });

  it("blames the runner when a wrapper exits 0 over a failed case that carries a trace", async () => {
    fake.onRun = (dir) => {
      const failed = { ...REPORT.testResults[0], assertionResults: [{
        ancestorTitles: ["m"], title: "fails", status: "failed",
        failureMessages: ["Error: ENOSPC: no space left on device, write"],
      }] };
      writeFileSync(join(dir, "report.json"), JSON.stringify({ testResults: [failed] }));
      return { ...OK, exitCode: 0, output: "wrapper: done" };
    };
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toMatch(/left its trace in the run: ENOSPC: no space left on device/);
  });

  it("leaves a green report with exit 0 green, whatever the stream saw", async () => {
    fake.onRun = (dir) => {
      const green = { ...REPORT.testResults[0], status: "passed", assertionResults: [
        { ancestorTitles: ["m"], title: "passes", status: "passed" },
      ] };
      writeFileSync(join(dir, "report.json"), JSON.stringify({ testResults: [green] }));
      return { ...OK, exitCode: 0, output: "ok", watched: "JavaScript heap out of memory" };
    };
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: 0, loadError: false });
  });

  it("reads a reader answer with no limits line as a runner fault", async () => {
    fake.onReport = (real) => ({ ...real, output: real.output.replace("relevo-limits:none\n", "") });
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: null, loadError: true, cases: [] });
    expect(r.output).toMatch(/could not read the report \(no frame\)/);
  });

  it("reads a report that is not a regular file as the agent's load error", async () => {
    fake.onRun = (dir) => {
      mkdirSync(join(dir, "report.json"));
      return { ...OK, exitCode: 1 };
    };
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: 1, loadError: true, cases: [] });
  });

  it("checks the container is still running after the test step, by name", async () => {
    await runner.run(request("ok"));
    const name = nameOf(fake.testContainers()[0]);
    const inspect = fake.calls.filter((c) => c.args[0] === "inspect");
    expect(inspect.map((c) => c.args)).toEqual([
      ["inspect", "--type", "container", "--format", "{{.State.Running}}", name],
    ]);
  });

  it("never follows a report the container replaced with a symlink", async () => {
    fake.onRun = (dir) => {
      symlinkSync(join(clone, "..", "secret.json"), join(dir, "report.json"));
      return { ...OK, exitCode: 1 };
    };
    writeFileSync(join(root, "secret.json"), JSON.stringify(REPORT));
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: 1, loadError: true, cases: [] });
  });

  it("turns a docker daemon that cannot start into a runner fault, not a throw", async () => {
    fake.onRun = () => ({ ...OK, exitCode: null, error: "spawn docker ENOENT" });
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: null, loadError: true });
    expect(r.output).toContain("spawn docker ENOENT");
  });

  it("cleans up and returns a fault when the exec port throws", async () => {
    fake.onRun = () => { throw new Error("boom"); };
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: null, loadError: true });
    expect(r.output).toContain("boom");
    expect(worktrees()).toHaveLength(1);
    expect(readdirSync(work)).toEqual([]);
  });

  it("refuses a configuration it cannot trust at construction", () => {
    expect(() => new DockerRunner({
      image: "node:22", cloneDir: clone, cacheDir: cache, workDir: work, user: "1000:1000",
    }, fake)).toThrow();
  });
});
