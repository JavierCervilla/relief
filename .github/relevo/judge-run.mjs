#!/usr/bin/env node
/**
 * The `relevo-judge` job (RELE-28): runs the test files a pull request ADDS three times with vitest's
 * JSON reporter and writes one `relevo.judge-report/v1` report (src/desk/judge/report.ts) to
 * `REPORT_PATH`. The next workflow step uploads it as the `relevo-judge-report` artifact of the run,
 * which the desk's J4 reads by the PR head sha.
 *
 * The runs execute the agent's code. They are wrapped in `::stop-commands::<random token>`, which
 * stops what the vitest process itself prints on stdout from issuing workflow commands. It is not a
 * guarantee: a detached child, `sudo`, or a write to the runner's file-command paths can still get
 * past it, and the code can forge the report. That is the accepted risk A2 (RELE-4 design §7),
 * closed by the phase-2 sandbox, not here.
 *
 * Usage (CI): BASE_SHA=<pr base> HEAD_SHA=<pr head> REPORT_PATH=<file> node .github/relevo/judge-run.mjs
 */

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SCHEMA = "relevo.judge-report/v1";
export const RUNS = 3;
/**
 * The desk never parses a report longer than this (`MAX_REPORT_CHARS` in src/desk/judge/report.ts),
 * so a longer one is not written at all: the desk sees no_test_report.
 */
export const MAX_REPORT_CHARS = 2_000_000;
/** vitest's default include: what counts as a test file among the added ones. */
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
/** One run of the added tests; past it the run has no report, a load error. */
const RUN_TIMEOUT_MS = 90_000;

function git(cwd, args) {
  const run = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (run.status !== 0) throw new Error(`git ${args[0]} failed: ${run.stderr}`);
  return run.stdout;
}

/** Test files that exist at `head` and not at the merge base of `base` and `head`. */
export function addedTestFiles(cwd, base, head) {
  const mergeBase = git(cwd, ["merge-base", base, head]).trim();
  const diff = ["diff", "--name-only", "-z", "--no-renames", "--diff-filter=A", mergeBase, head];
  // A path starting with `-` would reach vitest's argv as an option: it is not run.
  return git(cwd, diff).split("\0").filter((path) => TEST_FILE.test(path) && !path.startsWith("-"));
}

/** vitest names a file by its absolute path; the report names it relative to the checkout. */
function relativeTo(root, name) {
  const prefix = `${root.replace(/\/+$/, "")}/`;
  return name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

/** vitest's `pending`, `todo`, `skipped` and anything new: not run. */
const statusOf = (status) => (status === "passed" || status === "failed" ? status : "skipped");

const toCase = (file, a) => ({
  file,
  ancestorTitles: Array.isArray(a?.ancestorTitles) ? a.ancestorTitles.map(String) : [],
  title: String(a?.title ?? ""),
  status: statusOf(a?.status),
});

/**
 * One run of the report from vitest's JSON report, keeping only the added files. A file that failed
 * with a message failed outside its cases (it did not load, or a hook threw): a load error. No
 * report at all is one too.
 */
export function reduceRun(vitestJson, root, files) {
  const results = vitestJson?.testResults;
  if (!Array.isArray(results)) return { load_error: true, cases: [] };
  const wanted = new Set(files);
  const mine = results
    .map((r) => ({ ...r, file: relativeTo(root, String(r?.name ?? "")) }))
    .filter((r) => wanted.has(r.file));
  return {
    load_error: mine.some((r) => r.status === "failed" && (r.message ?? "") !== ""),
    cases: mine.flatMap((r) => (Array.isArray(r.assertionResults) ? r.assertionResults : []).map((a) => toCase(r.file, a))),
  };
}

export const buildReport = (headSha, runs) => ({ schema: SCHEMA, head_sha: headSha, runs });

/** The report's text, or null when the desk would not parse it for its size. */
export function reportText(report) {
  const json = JSON.stringify(report);
  return json.length > MAX_REPORT_CHARS ? null : json;
}

/**
 * Writes the report to `out`, or leaves no file there when it does not fit. A file the agent's code
 * planted at `out` during the runs is removed first, so it is never uploaded in the report's place.
 */
function writeReport(out, text, write) {
  rmSync(out, { force: true });
  if (text === null) {
    write(`relevo-judge: the report passes ${MAX_REPORT_CHARS} chars; no report written\n`);
    return;
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, text);
}

/** Runs `fn` with the runner's command processing stopped; resumes it whatever `fn` does. */
export function withStopCommands(write, token, fn) {
  write(`::stop-commands::${token}\n`);
  try {
    return fn();
  } finally {
    write(`\n::${token}::\n`);
  }
}

/** One vitest run of `files` with the JSON reporter; its parsed report, or null when it left none. */
export function vitestOnce(cwd, files) {
  const dir = mkdtempSync(join(tmpdir(), "relevo-judge-"));
  const out = join(dir, "report.json");
  const vitest = join(cwd, "node_modules/vitest/vitest.mjs");
  const env = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? dir, CI: "true" };
  const args = [vitest, "run", "--reporter=json", `--outputFile=${out}`, ...files];
  // A red run exits 1: the result is read from the report, never from the exit code.
  spawnSync(process.execPath, args, { cwd, env, stdio: ["ignore", "inherit", "inherit"], timeout: RUN_TIMEOUT_MS });
  try {
    return JSON.parse(readFileSync(out, "utf8"));
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runAll(cwd, files, runOnce) {
  const root = realpathSync(cwd);
  return Array.from({ length: RUNS }, () => reduceRun(runOnce(cwd, files), root, files));
}

/**
 * The whole job: the report of `head` written to `out`. With no added test file nothing runs (a bare
 * `vitest run` would run the whole suite) and the runs carry no case. Exits normally whatever the
 * tests say: a red run is a result, not a failure of the job.
 */
export function judge({ cwd, base, head, out, write, runOnce = vitestOnce, token = randomBytes(16).toString("hex") }) {
  const files = addedTestFiles(cwd, base, head);
  const runs = files.length === 0
    ? Array.from({ length: RUNS }, () => ({ load_error: false, cases: [] }))
    : withStopCommands(write, token, () => runAll(cwd, files, runOnce));
  writeReport(out, reportText(buildReport(head, runs)), write);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { BASE_SHA, HEAD_SHA, REPORT_PATH } = process.env;
  if (!BASE_SHA || !HEAD_SHA || !REPORT_PATH) throw new Error("BASE_SHA, HEAD_SHA and REPORT_PATH are required");
  const write = (text) => process.stdout.write(text);
  judge({ cwd: process.cwd(), base: BASE_SHA, head: HEAD_SHA, out: REPORT_PATH, write });
}
