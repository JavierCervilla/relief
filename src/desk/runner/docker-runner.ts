/**
 * `RunnerPort` over Docker (RELE-31). Each run gets a detached worktree of the
 * desk's clone at the commit, the commit's dependencies from the lockfile
 * cache, and one disposable container: no network, no root, no capabilities,
 * a read-only filesystem, bounded CPU, memory, processes and time. The
 * checkout and the modules are mounted read-only; the container writes only
 * its tmpfs, /report included, where the desk reads vitest's JSON report
 * with `docker exec` before removing the container. Nothing the container
 * runs writes the host's disk. It never throws: a failure of its own is a
 * RunResult with `exitCode: null` and `loadError: true`. docker exec exits 1
 * on a daemon error, as vitest does on a red case, so the runner never reads
 * a fault from that code: the container must still run after the test step,
 * the launcher must have left this run's nonce in its start marker (the
 * program started), and the report counts only as its reader framed it.
 */

import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp } from "node:fs/promises";
import { join } from "node:path";

import type { RunnerPort, RunRequest, RunResult } from "../ports.js";
import { Sha1Hex } from "../primitives.js";
import {
  addWorktree, checkTreeSize, removeRunDir, type GitContext,
} from "./checkout.js";
import { RunnerConfigSchema, type RunnerConfigInput } from "./config.js";
import { ensureDeps, type DepsContext } from "./deps.js";
import { inContainer } from "./container.js";
import {
  reportArgs, runArgs, runningArgs, testArgs, type RunMounts,
} from "./docker-args.js";
import { SpawnExecPort, type ExecPort } from "./exec.js";
import { EXHAUSTED } from "./exhausted.js";
import { lost, readReport, toResult, type ReportRead } from "./result.js";

const MAX_REPORT_BYTES = 32 * 1024 * 1024;
/** The reader's two frame lines, on top of the report's bytes. */
const FRAME_BYTES = 128;
const READ_TIMEOUT_MS = 60_000;
const INSPECT_TIMEOUT_MS = 30_000;

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export class DockerRunner implements RunnerPort {
  readonly #ctx: DepsContext & GitContext;

  /** Throws on a configuration it cannot trust: at boot, never in a run. */
  constructor(input: RunnerConfigInput, exec: ExecPort = new SpawnExecPort()) {
    const config = RunnerConfigSchema.parse(input);
    const dockerEnv = Object.fromEntries(
      Object.entries(config.hostEnv).filter(
        (e): e is [string, string] => e[1] !== undefined,
      ),
    );
    this.#ctx = { exec, config, dockerEnv };
  }

  async run(request: RunRequest): Promise<RunResult> {
    const commit = Sha1Hex.safeParse(request.commit);
    if (!commit.success || (request.argv[0] ?? "") === "") {
      return lost("runner: the request has no full commit SHA or no program");
    }
    let dir: string | null = null;
    try {
      dir = await mkdtemp(join(this.#ctx.config.workDir, "relevo-run-"));
      return await this.#inDir(dir, commit.data, request.argv);
    } catch (error) {
      return lost(`runner: ${message(error)}`);
    } finally {
      if (dir !== null) {
        await removeRunDir(this.#ctx, dir, join(dir, "checkout"));
      }
    }
  }

  async #inDir(dir: string, commit: string, argv: string[]) {
    const checkout = join(dir, "checkout");
    const tooBig = await checkTreeSize(this.#ctx, commit);
    if (tooBig !== null) return lost(`runner: ${tooBig}`);
    const gitError = await addWorktree(this.#ctx, checkout, commit);
    if (gitError !== null) return lost(`runner: checkout failed: ${gitError}`);
    const deps = await ensureDeps(this.#ctx, checkout);
    if ("fault" in deps) return lost(deps.fault);
    // The mount point of the modules. Not recursive: a node_modules the
    // commit carries (a symlink, say) fails here, never mounted or followed.
    await mkdir(join(checkout, "node_modules"));
    return this.#container({ checkout, modules: deps.modules }, argv);
  }

  #container(mounts: RunMounts, argv: string[]): Promise<RunResult> {
    const { exec, config, dockerEnv: env } = this.#ctx;
    const { timeoutMs, maxOutputBytes } = config;
    const name = `relevo-run-${randomUUID()}`;
    return inContainer(this.#ctx, {
      name,
      args: runArgs(config, name, mounts),
      timeoutMs,
      fault: (why) => lost(`runner: ${why}`),
      use: async () => {
        const nonce = randomBytes(16).toString("hex");
        const ran = await exec.exec("docker", testArgs(name, argv, nonce), {
          env, timeoutMs, maxOutputBytes, watch: EXHAUSTED,
        });
        const read: ReportRead = ran.timedOut || ran.error !== null
          ? { report: null }
          : await this.#afterTest(name, nonce);
        return toResult(ran, read, { timeoutMs, maxOutputBytes });
      },
    });
  }

  /**
   * The report, once docker says the container outlived the test step and
   * the program started.
   */
  async #afterTest(name: string, nonce: string): Promise<ReportRead> {
    const { exec, dockerEnv: env } = this.#ctx;
    const up = await exec.exec("docker", runningArgs(name), {
      env, timeoutMs: INSPECT_TIMEOUT_MS, maxOutputBytes: 4096,
    });
    if (up.exitCode !== 0 || up.timedOut || up.output.trim() !== "true") {
      return {
        fault: "the container is not running after the test step " +
          `(docker inspect: exit ${String(up.exitCode)})\n${up.output}`,
      };
    }
    return readReport(await exec.exec(
      "docker",
      reportArgs(name, MAX_REPORT_BYTES),
      {
        env,
        timeoutMs: READ_TIMEOUT_MS,
        maxOutputBytes: MAX_REPORT_BYTES + FRAME_BYTES,
      },
    ), nonce);
  }
}
