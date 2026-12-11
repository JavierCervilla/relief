/**
 * The one way `runner/` starts a process: a program and an argv array,
 * `shell: false`, only the env it is given, stdout and stderr interleaved in
 * one capped buffer, killed past its timeout. It never throws: a program
 * that cannot start is `error`, with no exit code. Injectable, so the
 * runner's tests read the exact argv without Docker.
 */

import { spawn } from "node:child_process";

export interface ExecOptions {
  cwd?: string;
  env: Record<string, string>;
  timeoutMs: number;
  maxOutputBytes: number;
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

export class SpawnExecPort implements ExecPort {
  exec(file: string, args: readonly string[], options: ExecOptions) {
    const sink = new OutputSink(options.maxOutputBytes);
    const child = spawn(file, args, {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", sink.push);
    child.stderr.on("data", sink.push);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, options.timeoutMs);
    return new Promise<ExecResult>((resolve) => {
      const settle = (exitCode: number | null, error: string | null) => {
        clearTimeout(timer);
        const { truncated } = sink;
        resolve({ exitCode, output: sink.text(), truncated, timedOut, error });
      };
      child.once("error", (e) => settle(null, e.message));
      child.once("close", (code) => settle(code, null));
    });
  }
}
