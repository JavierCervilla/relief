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
 * program started), and the report counts only as its reader framed it. A
 * container docker would not remove is told in `retained` and on stderr,
 * never in the output, so the verdict stays as it was.
 */

import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp } from "node:fs/promises";
import { join } from "node:path";

import type {
  RunnerPort, RunOverlay, RunRequest, RunResult,
} from "../ports.js";
import { Sha1Hex } from "../primitives.js";
import {
  addWorktree, applyOverlay, checkTreeSize, removeRunDir, type GitContext,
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
import { RunOverlaySchema } from "./wire.js";

const MAX_REPORT_BYTES = 32 * 1024 * 1024;
/** The reader's two frame lines, on top of the report's bytes. */
const FRAME_BYTES = 128;
const READ_TIMEOUT_MS = 60_000;
const INSPECT_TIMEOUT_MS = 30_000;

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * `signal`: the caller stopped waiting (RELE-22); no install or test step
 * starts, a running test step is killed, and no report is read.
 */
type RunContext = DepsContext & GitContext & {
  signal?: AbortSignal | undefined;
  /** Files copied over the checkout before the install (RELE-53). */
  overlay?: RunOverlay | undefined;
};

const CANCELLED = "runner: cancelled: the caller stopped waiting";

/** A function, not an inline test: TS would keep a check's narrowing across an await. */
const cancelled = (ctx: RunContext): boolean => ctx.signal?.aborted === true;

/**
 * The containers docker kept, told beside the output, never in it: intake
 * hashes the output, and a daemon fault must not change the verdict.
 */
function withRetained(result: RunResult, retained: string[]): RunResult {
  if (retained.length === 0) return result;
  for (const why of retained) {
    process.stderr.write(`relevo-desk: runner: ${why}\n`);
  }
  return { ...result, retained: [...retained] };
}

export class DockerRunner implements RunnerPort {
  readonly #ctx: Omit<RunContext, "retained">;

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
    const overlay = request.overlay === undefined
      ? undefined
      : RunOverlaySchema.safeParse(request.overlay).data;
    if (request.overlay !== undefined && overlay === undefined) {
      return lost("runner: the request's overlay is not valid");
    }
    if (request.signal?.aborted === true) return lost(CANCELLED);
    const ctx: RunContext = {
      ...this.#ctx, retained: [], signal: request.signal, overlay,
    };
    return withRetained(await this.#inRunDir(ctx, commit.data, request.argv),
      ctx.retained);
  }

  async #inRunDir(ctx: RunContext, commit: string, argv: string[]) {
    let dir: string | null = null;
    try {
      dir = await mkdtemp(join(ctx.config.workDir, "relevo-run-"));
      return await this.#inDir(ctx, dir, commit, argv);
    } catch (error) {
      return lost(`runner: ${message(error)}`);
    } finally {
      if (dir !== null) {
        await removeRunDir(ctx, dir, join(dir, "checkout"));
      }
    }
  }

  async #inDir(ctx: RunContext, dir: string, commit: string, argv: string[]) {
    const checkout = join(dir, "checkout");
    const fault = await this.#checkout(ctx, checkout, commit);
    if (fault !== null) return lost(`runner: ${fault}`);
    // A budget spent during the checkout starts no install.
    if (cancelled(ctx)) return lost(CANCELLED);
    const deps = await ensureDeps(ctx, checkout);
    if ("fault" in deps) return lost(deps.fault);
    // The install is not cut short (the next run reuses it); only the test step is skipped.
    if (cancelled(ctx)) return lost(CANCELLED);
    // The mount point of the modules. Not recursive: a node_modules the
    // commit carries (a symlink, say) fails here, never mounted or followed.
    await mkdir(join(checkout, "node_modules"));
    return this.#container(ctx, { checkout, modules: deps.modules }, argv);
  }

  /**
   * null once the worktree is at `commit` with the overlay on it, else why
   * not. The overlay's commit is measured too: its tree holds the base's
   * files and the overlaid ones.
   */
  async #checkout(ctx: RunContext, checkout: string, commit: string) {
    const commits = [commit, ...(ctx.overlay ? [ctx.overlay.commit] : [])];
    for (const each of commits) {
      const tooBig = await checkTreeSize(ctx, each);
      if (tooBig !== null) return tooBig;
    }
    const gitError = await addWorktree(ctx, checkout, commit);
    if (gitError !== null) return `checkout failed: ${gitError}`;
    if (ctx.overlay === undefined) return null;
    const overlaid = await applyOverlay(ctx, checkout, ctx.overlay);
    return overlaid === null ? null : `overlay failed: ${overlaid}`;
  }

  #container(
    ctx: RunContext,
    mounts: RunMounts,
    argv: string[],
  ): Promise<RunResult> {
    const { exec, config, dockerEnv: env } = ctx;
    const { timeoutMs, maxOutputBytes } = config;
    const name = `relevo-run-${randomUUID()}`;
    return inContainer(ctx, {
      name,
      args: runArgs(config, name, mounts),
      timeoutMs,
      fault: (why) => lost(`runner: ${why}`),
      use: async () => {
        const nonce = randomBytes(16).toString("hex");
        const ran = await exec.exec("docker", testArgs(name, argv, nonce), {
          env, timeoutMs, maxOutputBytes, watch: EXHAUSTED, signal: ctx.signal,
        });
        // The caller stopped waiting: no report is read (the container is still removed).
        if (cancelled(ctx)) return lost(CANCELLED);
        const read: ReportRead = ran.timedOut || ran.error !== null
          ? { report: null }
          : await this.#afterTest(name, nonce, ctx.signal);
        return toResult(ran, read, { timeoutMs, maxOutputBytes });
      },
    });
  }

  /**
   * The report, once docker says the container outlived the test step and
   * the program started.
   */
  async #afterTest(
    name: string,
    nonce: string,
    signal: AbortSignal | undefined,
  ): Promise<ReportRead> {
    const { exec, dockerEnv: env } = this.#ctx;
    const up = await exec.exec("docker", runningArgs(name), {
      env, timeoutMs: INSPECT_TIMEOUT_MS, maxOutputBytes: 4096, signal,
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
        signal,
      },
    ), nonce);
  }
}
