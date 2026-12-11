import { execFileSync } from "node:child_process";
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { cacheKey } from "../../../src/desk/runner/deps.js";
import { DockerRunner } from "../../../src/desk/runner/docker-runner.js";
import { OUTPUT_TRUNCATED } from "../../../src/desk/runner/result.js";
import { FakeDocker, OK } from "./fake-docker.js";

const IMAGE = `node:22-slim@sha256:${"c".repeat(64)}`;
const LOCK = '{"lockfileVersion":3}';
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
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

let fake: FakeDocker;
let runner: DockerRunner;
let work: string;
let cache: string;

beforeEach(() => {
  work = mkdtempSync(join(root, "work-"));
  cache = mkdtempSync(join(root, "cache-"));
  fake = new FakeDocker();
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
  it("reads a red case from the JSON report, rooted at /work", async () => {
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: 1, loadError: false, root: "/work" });
    expect(r.output).toBe("FAIL m > fails");
    expect(r.cases).toEqual([
      { file: "tests/a.test.ts", ancestorTitles: ["m"], title: "passes", status: "passed" },
      { file: "tests/a.test.ts", ancestorTitles: ["m"], title: "fails", status: "failed" },
    ]);
  });

  it("runs the command argv through docker, never a shell", async () => {
    await runner.run(request("ok"));
    const [run] = fake.docker("run");
    const at = run?.args.indexOf(IMAGE) ?? -1;
    expect(run?.args.slice(at + 1, at + ARGV.length)).toEqual(ARGV.slice(1));
    expect(fake.calls.map((c) => c.file).every((f) => f === "git" || f === "docker")).toBe(true);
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
    const mount = fake.docker("run")[0]?.args.find((a) => a.includes("dst=/work/node_modules"));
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
    expect(fake.docker("run")).toHaveLength(0);
  });

  it("uses the entry of a run that published the same lockfile first", async () => {
    const entry = join(cache, cacheKey(IMAGE, Buffer.from(LOCK)));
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
    const entry = join(cache, cacheKey(IMAGE, Buffer.from(LOCK)));
    fake.onDeps = (dir) => {
      mkdirSync(join(dir, "node_modules"));
      writeFileSync(entry, "not a directory");
      return OK;
    };
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: null, loadError: true });
    expect(fake.docker("run")).toHaveLength(0);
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
    expect(fake.docker("run")).toHaveLength(0);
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
    const run = fake.docker("run")[0]?.args ?? [];
    const named = run[run.indexOf("--name") + 1];
    expect(named).toMatch(/^relevo-run-[0-9a-f-]{36}$/);
    expect(fake.docker("other").map((c) => c.args)).toContainEqual(["kill", named]);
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

  it("reads a missing report as a load error with the exit code it saw", async () => {
    fake.onRun = () => ({ ...OK, exitCode: 1, output: "Startup Error" });
    const r = await runner.run(request("ok"));
    expect(r).toMatchObject({ exitCode: 1, loadError: true, cases: [] });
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
