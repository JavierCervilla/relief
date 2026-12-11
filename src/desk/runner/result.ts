/**
 * A container's exit turned into a RunResult. The cases come from vitest's
 * JSON report, never from the exit code. A run that did not end on its own
 * (timed out, docker could not start it, killed) has `exitCode: null` and no
 * cases, whatever report it left: the runner's fault, never the agent's.
 * So is a report the runner could not read, any run with no start marker
 * of its own, and any run that hit a runner limit (the memory limit kills
 * the biggest process, often a vitest worker, so no 137 tells): only the
 * reader's own framed answer (`missing`, `invalid`) after the launcher
 * started the program, with no limit hit, is the agent's.
 */

import type { RunResult } from "../ports.js";
import { parseVitestJson } from "../vitest-report.js";
import { WORK_DIR } from "./config.js";
import {
  LIMITS_FRAME, REPORT_FRAME, STARTED_FRAME,
} from "./docker-args.js";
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

/**
 * What reading the report gave: its bytes, null when the reader framed it
 * missing or invalid (the agent's), or why the runner could not read it.
 */
export type ReportRead = { report: Buffer | null } | { fault: string };

const FRAME = new RegExp(
  `^${STARTED_FRAME}([0-9a-f]{32}|none)\\n` +
    `${LIMITS_FRAME}(none|[a-z0-9/._,-]+)\\n` +
    `${REPORT_FRAME}(missing|invalid|ok:(\\d+))\\n`,
);

/**
 * The reader's answer, trusted only whole: exit 0, framed, every byte, the
 * start marker holding this run's nonce, and no runner limit hit.
 */
export function readReport(r: ExecResult, nonce: string): ReportRead {
  const fault = (why: string) => ({
    fault: `could not read the report (${why})\n${r.output}`,
  });
  if (r.timedOut) return fault("timed out");
  if (r.error !== null) return fault(r.error);
  if (r.exitCode !== 0) return fault(`exit ${String(r.exitCode)}`);
  if (r.truncated) return fault("truncated");
  const frame = FRAME.exec(r.output);
  if (frame === null) return fault("no frame");
  const [head, started, limits, , bytes] = frame;
  const body = r.output.slice(head.length);
  const size = bytes === undefined ? 0 : Number(bytes);
  if (Buffer.byteLength(body) !== size) return fault("not every byte");
  if (started !== nonce) return fault("no start marker of this run");
  if (limits !== "none") {
    return { fault: `a runner limit was hit during the run: ${limits}` };
  }
  return { report: bytes === undefined ? null : Buffer.from(body) };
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
  read: ReportRead,
  limits: { timeoutMs: number; maxOutputBytes: number },
): RunResult {
  const cut = ran.truncated ? OUTPUT_TRUNCATED(limits.maxOutputBytes) : "";
  const output = `${ran.output}${cut}`;
  const why = whyLost(ran, limits.timeoutMs) ??
    ("fault" in read ? read.fault : null);
  if (why !== null) return lost(`${output}\n[relevo: runner: ${why}]`);
  const report = "report" in read ? read.report : null;
  const parsed = parseVitestJson(parseJson(report), WORK_DIR);
  return { exitCode: ran.exitCode, output, root: WORK_DIR, ...parsed };
}
