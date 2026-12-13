/**
 * An ExecPort for the runner's unit tests: `git` runs for real, `docker` is scripted. A started
 * container gets a host dir for each of its tmpfs mounts and keeps its binds; in an exec, `cp` and
 * `node -e` (the report reader, the full check) run for real on those dirs, `npm` calls `onDeps` with the install dir, and the
 * test step writes the start marker as the launcher does, then calls `onRun` with the report dir and the program's argv,
 * unless `refuseTest` says the daemon refused that exec. `docker rm` answers `onRemove`. The report reader's real result goes through `onReport`. `inspect`
 * says a container is running until `docker rm` or `remove` drops it. Each container gets a cgroup dir of its own, its
 * counters at zero.
 */

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { LAUNCHER, REPORT_FILE } from "../../../src/desk/runner/docker-args.js";
import {
  SpawnExecPort,
  type ExecOptions,
  type ExecPort,
  type ExecResult,
} from "../../../src/desk/runner/exec.js";

export const OK: ExecResult = {
  exitCode: 0,
  output: "",
  truncated: false,
  timedOut: false,
  error: null,
};

export interface Call {
  file: string;
  args: string[];
  options: ExecOptions;
}

/** The container path → host dir of each mount of a `docker run`, tmpfs ones made in `scratch`. */
function mountsOf(args: readonly string[], scratch: string): Map<string, string> {
  const mounts = new Map<string, string>();
  args.forEach((arg, i) => {
    if (args[i - 1] === "--tmpfs") mounts.set(arg.split(":")[0] ?? "", mkdtempSync(join(scratch, "tmpfs-")));
    const bind = /^type=bind,src=([^,]+),dst=([^,]+)/.exec(arg);
    if (bind) mounts.set(bind[2] ?? "", bind[1] ?? "");
  });
  // The container's own cgroup (v2), no limit hit yet.
  const cgroup = mkdtempSync(join(scratch, "cgroup-"));
  writeFileSync(join(cgroup, "memory.events"), "low 0\nhigh 0\nmax 0\noom 0\noom_kill 0\n");
  writeFileSync(join(cgroup, "pids.events"), "max 0\n");
  mounts.set("/sys/fs/cgroup", cgroup);
  return mounts;
}

/** `path` on the host, through the longest mount that holds it. */
function onHost(mounts: Map<string, string>, path: string): string {
  const dst = [...mounts.keys()].filter((d) => path === d || path.startsWith(`${d}/`))
    .sort((a, b) => b.length - a.length)[0];
  return dst === undefined ? path : `${mounts.get(dst) ?? ""}${path.slice(dst.length)}`;
}

export class FakeDocker implements ExecPort {
  readonly calls: Call[] = [];
  readonly #real = new SpawnExecPort();
  readonly #containers = new Map<string, Map<string, string>>();
  onStart: (args: string[]) => Promise<ExecResult> | ExecResult = () => OK;
  onReport: (real: ExecResult) => ExecResult = (real) => real;
  onInspect: (real: ExecResult) => ExecResult = (real) => real;
  onRun: (reportDir: string, args: string[]) => Promise<ExecResult> | ExecResult = () => OK;
  onRemove: (name: string) => ExecResult = () => OK;
  /** The daemon's answer to the test step's exec, when it refuses it: nothing runs in the container. */
  refuseTest: ExecResult | null = null;
  onDeps: (dir: string) => ExecResult = (dir) => {
    mkdirSync(join(dir, "node_modules", "vitest"), { recursive: true });
    return OK;
  };

  constructor(readonly scratch: string) {}

  async exec(file: string, args: readonly string[], options: ExecOptions): Promise<ExecResult> {
    this.calls.push({ file, args: [...args], options });
    if (file === "git") return this.#real.exec(file, args, options);
    if (args[0] === "run") return this.#start([...args]);
    if (args[0] === "exec") return this.#inContainer(args.slice(1), options);
    if (args[0] === "inspect") return this.onInspect(this.#inspect(args.at(-1) ?? ""));
    if (args[0] === "rm") return this.#rm(args.at(-1) ?? "");
    return OK;
  }

  /** `docker rm --force`: the daemon's answer; the container goes when it exits 0. */
  #rm(name: string): ExecResult {
    const r = this.onRemove(name);
    if (r.exitCode === 0) this.remove(name);
    return r;
  }

  /** The container is gone, as if the daemon removed it. */
  remove(name: string): void {
    this.#containers.delete(name);
  }

  #inspect(name: string): ExecResult {
    if (this.#containers.has(name)) return { ...OK, output: "true\n" };
    return { ...OK, exitCode: 1, output: `Error: No such container: ${name}` };
  }

  async #start(args: string[]): Promise<ExecResult> {
    const r = await this.onStart(args);
    if (r.exitCode === 0) this.#containers.set(args[args.indexOf("--name") + 1] ?? "", mountsOf(args, this.scratch));
    return r;
  }

  async #inContainer(rest: readonly string[], options: ExecOptions): Promise<ExecResult> {
    const [name = "", ...cmd] = rest[0] === "--user" ? rest.slice(2) : rest;
    const mounts = this.#containers.get(name);
    if (mounts === undefined) return { ...OK, exitCode: 1, output: `No such container: ${name}` };
    const host = (p: string) => onHost(mounts, p);
    if (FakeDocker.isTest(cmd) && this.refuseTest !== null) return this.refuseTest;
    if (cmd[2] === LAUNCHER) return this.#launch(host, cmd.slice(4));
    if (cmd[0] === "npm") return this.onDeps(host("/deps"));
    if (cmd[0] === "cp") return this.#real.exec("cp", cmd.slice(1).map(host), options);
    if (cmd[0] === "node" && cmd.includes(REPORT_FILE)) {
      return this.onReport(await this.#real.exec(process.execPath, cmd.slice(1).map(host), options));
    }
    if (cmd[0] === "node") return this.#real.exec(process.execPath, cmd.slice(1).map(host), options);
    return this.onRun(host("/report"), cmd);
  }

  /** What the launcher does: a new marker holding the nonce, then the program. */
  #launch(host: (p: string) => string, [marker = "", nonce = "", ...argv]: string[]) {
    writeFileSync(host(marker), nonce, { flag: "wx" });
    return this.onRun(host("/report"), argv);
  }

  /** The test step: the exec that names the JSON report as vitest's output. */
  static isTest(args: readonly string[]): boolean {
    return args.some((a) => a.startsWith("--outputFile.json="));
  }

  /** start: `docker run`; deps: the npm step; test: the test command; removed: `docker rm`. */
  docker(kind: "start" | "deps" | "test" | "removed"): Call[] {
    return this.calls.filter((c) => {
      if (c.file !== "docker") return false;
      if (kind === "start") return c.args[0] === "run";
      if (kind === "removed") return c.args[0] === "rm";
      if (c.args[0] !== "exec") return false;
      if (c.args.includes("npm")) return kind === "deps";
      return kind === "test" && FakeDocker.isTest(c.args);
    });
  }

  /** The `docker run` of the test container (no network), in order. */
  testContainers(): Call[] {
    return this.docker("start").filter((c) => FakeDocker.isTestContainer(c.args));
  }

  /** A `docker run` with no network: the test container, not the deps one. */
  static isTestContainer(args: readonly string[]): boolean {
    return args[args.indexOf("--network") + 1] === "none";
  }

  /** The name of the container a call started or used. */
  static nameOf(call: Call | undefined): string {
    const args = call?.args ?? [];
    if (args[0] === "run") return args[args.indexOf("--name") + 1] ?? "";
    return (args[1] === "--user" ? args[3] : args[1]) ?? "";
  }
}
