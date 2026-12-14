/**
 * The one way `runner/` starts a process: a program and an argv array,
 * `shell: false`, only the env it is given, stdout and stderr interleaved in
 * one capped buffer, killed past its timeout with its whole process group (a
 * hook or helper it started holds no pipe open past it). It never throws: a
 * program
 * that cannot start is `error`, with no exit code. Injectable, so the
 * runner's tests read the exact argv without Docker.
 */

import { spawn, type ChildProcess } from "node:child_process";

export interface ExecOptions {
  cwd?: string;
  env: Record<string, string>;
  timeoutMs: number;
  maxOutputBytes: number;
  /**
   * Searched in every byte of stdout and of stderr, the ones dropped past
   * maxOutputBytes included: a match the cap cut is still seen. No `g`.
   */
  watch?: RegExp;
  /**
   * Kills the process group when it fires, as the timeout does (the caller stopped waiting,
   * RELE-22); the result then has no exit code and is not `timedOut`.
   */
  signal?: AbortSignal | undefined;
}

export interface ExecResult {
  /** null when the process did not exit on its own (killed, never ran). */
  exitCode: number | null;
  output: string;
  /** The output went past maxOutputBytes; the rest was read and dropped. */
  truncated: boolean;
  timedOut: boolean;
  /** Why the process could not start, else null. */
  error: string | null;
  /** The first match of `watch`, when one was given and printed. */
  watched?: string;
}

export interface ExecPort {
  exec(
    file: string,
    args: readonly string[],
    options: ExecOptions,
  ): Promise<ExecResult>;
}

/** Keeps the first `max` bytes and drains the rest: the pipe never fills. */
class OutputSink {
  readonly #chunks: Buffer[] = [];
  #size = 0;
  truncated = false;

  constructor(readonly max: number) {}

  push = (chunk: Buffer): void => {
    const room = this.max - this.#size;
    if (chunk.length > room) this.truncated = true;
    if (room <= 0) return;
    const kept = chunk.subarray(0, room);
    this.#chunks.push(kept);
    this.#size += kept.length;
  };

  text(): string {
    return Buffer.concat(this.#chunks).toString("utf8");
  }
}

/** The text a match can span: longer than any pattern the runner watches. */
const WATCH_CARRY = 1024;

/**
 * Searches one stream as it comes, chunk by chunk, with the end of the last
 * chunk carried over so a match split across two chunks is still found.
 * latin1: a split multi-byte character never throws, and the runner's
 * patterns are ASCII.
 */
class StreamWatch {
  #tail = "";

  constructor(
    readonly re: RegExp,
    readonly found: (match: string) => void,
  ) {}

  push = (chunk: Buffer): void => {
    const text = this.#tail + chunk.toString("latin1");
    const hit = this.re.exec(text);
    if (hit !== null) this.found(hit[0]);
    this.#tail = text.slice(-WATCH_CARRY);
  };
}

/**
 * SIGKILL to the child's group, then our ends of its pipes closed: a
 * descendant that left the group cannot hold `close` back either.
 */
function killGroup(child: ChildProcess): void {
  try {
    if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
  child.stdout?.destroy();
  child.stderr?.destroy();
}

export class SpawnExecPort implements ExecPort {
  exec(file: string, args: readonly string[], options: ExecOptions) {
    const sink = new OutputSink(options.maxOutputBytes);
    const child = spawn(file, args, {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      // Its own process group, so the timeout kills its descendants too.
      detached: true,
    });
    child.stdout.on("data", sink.push);
    child.stderr.on("data", sink.push);
    let watched: string | undefined;
    const { watch } = options;
    if (watch !== undefined) {
      const found = (m: string) => { watched ??= m; };
      child.stdout.on("data", new StreamWatch(watch, found).push);
      child.stderr.on("data", new StreamWatch(watch, found).push);
    }
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child);
    }, options.timeoutMs);
    const { signal } = options;
    const abort = (): void => killGroup(child);
    if (signal?.aborted === true) abort();
    else signal?.addEventListener("abort", abort, { once: true });
    return new Promise<ExecResult>((resolve) => {
      const settle = (exitCode: number | null, error: string | null) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        const { truncated } = sink;
        const output = sink.text();
        const seen = watched === undefined ? {} : { watched };
        resolve({ exitCode, output, truncated, timedOut, error, ...seen });
      };
      child.once("error", (e) => settle(null, e.message));
      child.once("close", (code) => settle(code, null));
    });
  }
}
