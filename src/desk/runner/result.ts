/**
 * A container's exit turned into a RunResult. The cases come from vitest's
 * JSON report, never from the exit code. A run that did not end on its own
 * (timed out, docker could not start it, killed) has `exitCode: null` and no
 * cases, whatever report it left: the runner's fault, never the agent's.
 */

import type { RunResult } from "../ports.js";
import { parseVitestJson } from "../vitest-report.js";
import { WORK_DIR } from "./config.js";
import type { ExecResult } from "./exec.js";

/**
 * Exits that are docker's or the kernel's, not the test command's: 125 the
 * daemon failed, 126 the program cannot be invoked, 127 it is not in the
 * image, 137 SIGKILL (the memory limit, or a kill).
 */
const LOST_EXITS: ReadonlySet<number> = new Set([125, 126, 127, 137]);

export const OUTPUT_TRUNCATED = (max: number): string =>
  `\n[relevo: output truncated at ${max} bytes]`;

/** A run that never reached the container, or never ended on its own. */
export const lost = (output: string): RunResult => ({
  exitCode: null,
  output,
  root: WORK_DIR,
  loadError: true,
  cases: [],
});

function whyLost(ran: ExecResult, timeoutMs: number): string | null {
  if (ran.timedOut) return `timed out after ${timeoutMs} ms, container killed`;
  if (ran.error !== null) return `docker could not start: ${ran.error}`;
  if (ran.exitCode === null) return "docker ended without an exit code";
  if (LOST_EXITS.has(ran.exitCode)) return `docker exited ${ran.exitCode}`;
  return null;
}

function parseJson(report: Buffer | null): unknown {
  if (report === null) return null;
  try {
    return JSON.parse(report.toString("utf8"));
  } catch {
    return null;
  }
}

export function toResult(
  ran: ExecResult,
  report: Buffer | null,
  limits: { timeoutMs: number; maxOutputBytes: number },
): RunResult {
  const cut = ran.truncated ? OUTPUT_TRUNCATED(limits.maxOutputBytes) : "";
  const output = `${ran.output}${cut}`;
  const why = whyLost(ran, limits.timeoutMs);
  if (why !== null) return lost(`${output}\n[relevo: runner: ${why}]`);
  const parsed = parseVitestJson(parseJson(report), WORK_DIR);
  return { exitCode: ran.exitCode, output, root: WORK_DIR, ...parsed };
}
