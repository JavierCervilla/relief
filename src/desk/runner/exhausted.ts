/**
 * The traces a runner limit leaves when it bites inside the test's process
 * tree without a kernel counter seeing it: V8 aborting a worker at the heap
 * limit the memory cap set (no OOM kill), a tmpfs that filled and was freed
 * before the reader's statfs, a fork the pids limit refused. Read only from
 * what the runtime prints (the test step's output) and from vitest's JSON
 * report, never from the repo. The agent can print any of these on
 * purpose: that only turns its own run into a runner error, never into a
 * verdict on someone else, which is the direction the desk accepts.
 */

/**
 * What a limit prints: V8's fatal heap OOM, a worker that ran out of
 * memory or died, and the errno of a full disk, of exhausted file
 * descriptors, and of a refused fork, as Node and the shell format them
 * (`ENOSPC: no space left on device`, `spawn sh EAGAIN`). A bare code in
 * a title (`retries on ENOSPC`) does not match.
 */
export const EXHAUSTED = new RegExp([
  "JavaScript heap out of memory",
  "Reached heap limit",
  "Fatal process out of memory",
  "ERR_WORKER_OUT_OF_MEMORY",
  "Worker exited unexpectedly",
  "\\bENOSPC: no space left on device",
  "\\bEMFILE: too many open files",
  "\\bENFILE: file table overflow",
  "\\bcode: '(?:ENOSPC|EMFILE|ENFILE)'",
  "\\bspawn(?:Sync)? \\S+ EAGAIN\\b",
  "\\b[Ff]ork: (?:retry: )?Resource temporarily unavailable",
].join("|"));

interface ReportFile {
  status?: unknown;
  message?: unknown;
  assertionResults?: unknown;
}

const texts = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((t): t is string => typeof t === "string") : [];

const assertionsOf = (f: ReportFile): Record<string, unknown>[] =>
  Array.isArray(f.assertionResults)
    ? f.assertionResults.filter(
      (a): a is Record<string, unknown> => typeof a === "object" && a !== null,
    )
    : [];

/** A trace in one file of the report, or null. */
function inFile(f: ReportFile): string | null {
  const cases = assertionsOf(f);
  const messages = [
    ...texts([f.message]),
    ...cases.flatMap((a) => texts(a.failureMessages)),
  ];
  for (const m of messages) {
    const hit = EXHAUSTED.exec(m);
    if (hit !== null) return hit[0];
  }
  // vitest 5 marks the file of a worker that died (SIGABRT, SIGKILL)
  // failed, with no message and no failed case, and names no signal.
  const quiet = f.status === "failed" && (f.message ?? "") === "";
  if (quiet && !cases.some((a) => a.status === "failed")) {
    return "a test file failed with no failure of its own (its worker died)";
  }
  return null;
}

/**
 * Whether the report is one with no failed file and no failed case: the
 * only report an exit 0 keeps green.
 */
export function passedIn(report: unknown): boolean {
  if (typeof report !== "object" || report === null) return false;
  const files = (report as { testResults?: unknown }).testResults;
  if (!Array.isArray(files)) return false;
  return files.every((f) => {
    if (typeof f !== "object" || f === null) return false;
    const file = f as ReportFile;
    return file.status !== "failed" &&
      !assertionsOf(file).some((a) => a.status === "failed");
  });
}

/**
 * A trace of an exhausted resource in vitest's JSON report: in a failure
 * message or a file's message (never a title), or a file that failed with
 * no failure of its own. null when there is none or the report is not one.
 */
export function exhaustedIn(report: unknown): string | null {
  if (typeof report !== "object" || report === null) return null;
  const files = (report as { testResults?: unknown }).testResults;
  if (!Array.isArray(files)) return null;
  for (const f of files) {
    if (typeof f !== "object" || f === null) continue;
    const hit = inFile(f as ReportFile);
    if (hit !== null) return hit;
  }
  return null;
}
