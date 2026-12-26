#!/usr/bin/env node
/**
 * The `relevo-judge` job (RELE-28): runs every test case of the test files a pull request ADDS on
 * its own, three times, and writes one `relevo.judge-report/v1` report (src/desk/judge/report.ts) to
 * `REPORT_PATH`. The next workflow step uploads it as the `relevo-judge-report` artifact of the run,
 * which the desk's J4 reads by the PR head sha.
 *
 * Each case runs the way intake ran the red test: the `vitest-one` command of desk.config.json at
 * the head (protected by J3) with `<path>` and `<test_id>` filled as `resolveCommand` does, in its
 * own process. A whole-file run let a sibling case warm the module state the red case needed, and
 * the red case passed with no fix (adversarial round 1, H1). The cases are found by one collection
 * pass per file whose `-t` matches nothing: vitest lists every case, `it.each` expanded, as skipped,
 * without running a case body.
 *
 * Every collection pass and every case run also gets its own clean copy of the head, as intake runs
 * the red test on a clean checkout: a throwaway `git worktree` outside the checkout, with the
 * checkout's installed `node_modules` linked in, and an empty `HOME` and `TMPDIR` of its own. It is
 * removed when the process ends, also on a timeout or an error. A file a sibling case (or a file
 * loaded by the collection pass) wrote in the shared checkout made the red case pass with no fix
 * (adversarial round 2, H3). Residual risk, declared: writes to absolute paths outside the worktree,
 * `HOME` and `TMPDIR` (`/var/tmp`, the runner's home), and writes into the shared `node_modules`,
 * still cross from one case run to the next.
 *
 * The runs execute the agent's code. They are wrapped in `::stop-commands::<random token>`, which
 * stops what the vitest processes themselves print on stdout from issuing workflow commands. It is
 * not a guarantee: a detached child, `sudo`, or a write to the runner's file-command paths can still
 * get past it, and the code can forge the report. That is the accepted risk A2 (RELE-4 design §7),
 * closed by the phase-2 sandbox, not here.
 *
 * Usage (CI): BASE_SHA=<pr base> HEAD_SHA=<pr head> REPORT_PATH=<file> node .github/relevo/judge-run.mjs
 */

import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SCHEMA = "relevo.judge-report/v1";
export const RUNS = 3;
/**
 * The desk never parses a report longer than this (`MAX_REPORT_CHARS` in src/desk/judge/report.ts),
 * so a longer one is not written at all: the desk sees no_test_report.
 */
export const MAX_REPORT_CHARS = 2_000_000;
/** The desk's limits on one case (report.ts and `RepoPathSchema`); a case past them is left out. */
export const MAX_PATH_CHARS = 300;
export const MAX_TITLE_CHARS = 300;
export const MAX_ANCESTOR_TITLES = 20;
const PATH_CHARS = /^[A-Za-z0-9._\-/@+]+$/;
/**
 * More cases than this and no report. Measured on a 4-CPU container with `npx`, 4 processes at a
 * time: 150 trivial cases (451 vitest processes) took 65 s in one shared checkout (fix 2) and 113 s
 * with a clean worktree per process (fix 3; 20 cases, 24.7 s; a worktree alone is about 9 ms to add
 * and remove). A GitHub runner three times slower still fits 150 in about 6 minutes, inside the
 * deadline.
 */
export const MAX_CASES = 150;
/**
 * Every run together stops here and leaves no report. With about a minute of install, the worst
 * case is about 11 minutes, under 60 % of the job's 20.
 */
export const DEADLINE_MS = 10 * 60_000;
/** One case process; past it the case's run is a load error. */
const CASE_TIMEOUT_MS = 60_000;
/** The intake command for the red test, and the one used when desk.config.json has none. */
export const COMMAND = "vitest-one";
export const DEFAULT_TEMPLATE = ["npx", "vitest", "run", "<path>", "-t", "<test_id>"];
/** A `-t` pattern that matches no name: the collection pass runs no case body. */
export const MATCH_NOTHING = "(?!)";
/** vitest's default include: what counts as a test file among the added ones. */
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
// The same metacharacters as `testIdPattern` in src/desk/vitest-report.ts.
const REGEX_META = /[.*+?^${}()|[\]\\]/g;

export function git(cwd, args) {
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

/** `testIdPattern` of src/desk/vitest-report.ts: anchored, metacharacters escaped. */
export const testIdPattern = (testId) => `^${testId.replace(REGEX_META, "\\$&")}$`;

/**
 * The template with `<path>` and a raw `-t` pattern, in one pass (RELE-58): a path never completes
 * a `<test_id>`. A function replacer, so `$&` stays literal.
 */
export const fill = (template, path, pattern) =>
  template.map((arg) => arg.replace(/<path>|<test_id>/g, (found) => (found === "<path>" ? path : pattern)));

/** `resolveCommand` of src/desk/config.ts. */
export const resolveCommand = (template, path, testId) => fill(template, path, testIdPattern(testId));

const isStringArray = (value) => Array.isArray(value) && value.length > 0 && value.every((a) => typeof a === "string");

/** The `vitest-one` template of desk.config.json in `cwd`, or the default when there is none. */
export function commandTemplate(cwd) {
  let config;
  try {
    config = JSON.parse(readFileSync(join(cwd, "desk.config.json"), "utf8"));
  } catch {
    return DEFAULT_TEMPLATE;
  }
  const template = config?.commands?.[COMMAND];
  return isStringArray(template) ? template : DEFAULT_TEMPLATE;
}

export const casePath = (c) => [...c.ancestorTitles, c.title].join(" > ");

/** vitest names a file by its absolute path; the report names it relative to the checkout. */
function relativeTo(root, name) {
  const prefix = `${root.replace(/\/+$/, "")}/`;
  return name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

/** vitest's `pending`, `todo`, `skipped` and anything new: not run. */
const statusOf = (status) => (status === "passed" || status === "failed" ? status : "skipped");

/** The head of a failure output a repro report carries (`MAX_CASE_FAILURE_CHARS` of repro-report.ts). */
export const MAX_FAILURE_CHARS = 1000;
const MAX_DURATION_MS = 86_400_000;

/** A case's duration and the head of its failure output, when vitest gave them (RELE-30). */
function detailOf(a) {
  const detail = {};
  const ms = a?.duration;
  if (typeof ms === "number" && ms >= 0 && ms <= MAX_DURATION_MS) detail.duration_ms = ms;
  const messages = Array.isArray(a?.failureMessages) ? a.failureMessages.filter((m) => typeof m === "string") : [];
  if (statusOf(a?.status) === "failed" && messages.length > 0) detail.failure = messages.join("\n").slice(0, MAX_FAILURE_CHARS);
  return detail;
}

/** A case; with `detail` (the repro report's), also its duration and failure output. */
const toCase = (file, a, detail = false) => ({
  file,
  ancestorTitles: Array.isArray(a?.ancestorTitles) ? a.ancestorTitles.map(String) : [],
  title: String(a?.title ?? ""),
  status: statusOf(a?.status),
  ...(detail ? detailOf(a) : {}),
});

/**
 * The cases of `files` in one vitest JSON report. A file that failed with a message failed outside
 * its cases (it did not load, or a hook threw): a load error. No report at all is one too. With
 * `detail` each case also carries what `detailOf` reads; the judge report never does.
 */
export function reduceRun(vitestJson, root, files, detail = false) {
  const results = vitestJson?.testResults;
  if (!Array.isArray(results)) return { load_error: true, cases: [] };
  const wanted = new Set(files);
  const mine = results
    .map((r) => ({ ...r, file: relativeTo(root, String(r?.name ?? "")) }))
    .filter((r) => wanted.has(r.file));
  return {
    load_error: mine.some((r) => r.status === "failed" && (r.message ?? "") !== ""),
    cases: mine.flatMap((r) => (Array.isArray(r.assertionResults) ? r.assertionResults : []).map((a) => toCase(r.file, a, detail))),
  };
}

// `looksLikeCredential` of src/desk/primitives.ts, the same patterns (bound to it by a test).
const CREDENTIAL_RE = new RegExp(
  String.raw`(?<![A-Za-z0-9])(?:` +
    [
      String.raw`sk-ant-[A-Za-z0-9_-]{8,}`,
      String.raw`(?<!-)sk-[A-Za-z0-9_-]{20,}`,
      String.raw`gh[pousr]_[A-Za-z0-9]{20,}`,
      String.raw`github_pat_`,
      String.raw`glpat-`,
      String.raw`xox[abpr]-`,
      String.raw`AKIA[0-9A-Z]{16}`,
      String.raw`AIza[0-9A-Za-z_-]{35}`,
      String.raw`hf_[A-Za-z0-9]{30,}`,
      String.raw`xai-[A-Za-z0-9]{20,}`,
      String.raw`gsk_[A-Za-z0-9]{20,}`,
      String.raw`[sr]k_(?:live|test)_[A-Za-z0-9]{10,}`,
      String.raw`npm_[A-Za-z0-9]{36}`,
      String.raw`ya29\.[A-Za-z0-9_-]{20,}`,
      String.raw`eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*`,
    ].join("|") +
    ")",
);
const UNBOUNDED_CREDENTIAL_RE = new RegExp(
  [
    String.raw`rlv_[a-z0-9_-]{40,}`,
    String.raw`-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----`,
    String.raw`://[^\s/@:]+:[^\s/@]+@`,
    String.raw`hooks\.slack\.com/services/`,
    String.raw`aws_secret_access_key"?\s*[=:]`,
  ].join("|"),
  "i",
);

export const looksLikeCredential = (text) => CREDENTIAL_RE.test(text) || UNBOUNDED_CREDENTIAL_RE.test(text);

/** `RepoPathSchema`: length, characters, work-tree segments, and nothing that looks like a credential. */
export function reportablePath(path) {
  if (path.length > MAX_PATH_CHARS || !PATH_CHARS.test(path) || looksLikeCredential(path)) return false;
  return path.split("/").every((seg) => seg !== "" && seg !== "." && seg !== ".." && !seg.startsWith("-") && seg.toLowerCase().replace(/\.+$/, "") !== ".git");
}

/**
 * A case the desk's schema accepts. One it would refuse is left out instead of voiding the report:
 * J4 reads only the red case, which passed intake under the same limits (H2).
 */
export const reportable = (c) =>
  reportablePath(c.file) &&
  c.ancestorTitles.length <= MAX_ANCESTOR_TITLES &&
  [...c.ancestorTitles, c.title].every((t) => t.length <= MAX_TITLE_CHARS);

export const buildReport = (headSha, runs) => ({ schema: SCHEMA, head_sha: headSha, runs });

/** The report's text, or null when the desk would not parse it for its size. */
export function reportText(report) {
  const json = JSON.stringify(report);
  return json.length > MAX_REPORT_CHARS ? null : json;
}

/**
 * Writes the report to `out`, or leaves nothing there when there is no report. Whatever the agent's
 * code planted at `out` during the runs, file or directory, is removed first, so it is never
 * uploaded in the report's place.
 */
function writeReport(out, text, write) {
  rmSync(out, { recursive: true, force: true });
  if (text === null) {
    write("relevo-judge: no report written (too many cases, past the deadline or too large)\n");
    return;
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, text);
}

/** Runs `fn` with the runner's command processing stopped; resumes it whatever `fn` does. */
export async function withStopCommands(write, token, fn) {
  write(`::stop-commands::${token}\n`);
  try {
    return await fn();
  } finally {
    write(`\n::${token}::\n`);
  }
}

/** Kills the process group `pid` leads; one already gone is fine. */
export function killGroup(pid) {
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // ESRCH: the group has no process left.
  }
}

/**
 * One vitest process in `cwd` with `env`, `argv` plus the JSON reporter; its parsed report, or null
 * when it left none. The process leads its own process group, and the whole group is killed when the
 * timeout passes and again when the leader exits: killing `npx` alone left vitest and its workers
 * running the agent's code into the next runs and past the job's end (RELE-29, F2). A process that
 * starts a session of its own (`setsid`) leaves the group and is not reached: accepted risk A2.
 */
export function vitestJson(cwd, argv, timeoutMs, env) {
  const dir = mkdtempSync(join(tmpdir(), "relevo-judge-"));
  const out = join(dir, "report.json");
  const [command = "npx", ...args] = argv;
  const options = { cwd, env, stdio: ["ignore", "inherit", "inherit"], detached: true };
  return new Promise((done) => {
    // A red run exits 1: the result is read from the report, never from the exit code. A command
    // that cannot start leaves no report: a load error.
    const child = spawn(command, [...args, "--reporter=json", `--outputFile=${out}`], options);
    const timer = setTimeout(() => killGroup(child.pid), timeoutMs);
    const finish = () => {
      clearTimeout(timer);
      if (child.pid !== undefined) killGroup(child.pid);
      done(readJson(out));
      rmSync(dir, { recursive: true, force: true });
    };
    child.once("error", finish);
    child.once("exit", finish);
  });
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

/** Runs `fn` on every item, at most `limit` at a time, keeping the order of the results. */
export async function pool(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export const unique = (cases) => [...new Map(cases.map((c) => [`${c.file}\0${casePath(c)}`, c])).values()];

/**
 * `to` as a real directory, as `npm ci` leaves it, with each entry of `from` linked in. A link in its
 * place is not what the usual ignore rule `node_modules/` matches: git listed it as untracked, and a
 * red test that looks at the working tree stayed red with a correct fix (round 3, H4).
 */
function linkModules(from, to) {
  if (!existsSync(from)) return;
  mkdirSync(to);
  for (const entry of readdirSync(from)) symlinkSync(join(from, entry), join(to, entry));
}

/**
 * A clean copy of the head for one vitest process: a detached worktree outside the checkout, the
 * checkout's `node_modules` linked in (install output, not the agent's state), and an empty `HOME`
 * and `TMPDIR`.
 */
export function makeBox(checkout, head) {
  const dir = mkdtempSync(join(tmpdir(), "relevo-judge-box-"));
  const box = { dir, cwd: join(dir, "wt"), env: { PATH: process.env.PATH ?? "", HOME: join(dir, "home"), TMPDIR: join(dir, "tmp"), CI: "true" } };
  mkdirSync(box.env.HOME);
  mkdirSync(box.env.TMPDIR);
  try {
    git(checkout, ["worktree", "add", "--detach", "--quiet", box.cwd, head]);
    linkModules(join(checkout, "node_modules"), join(box.cwd, "node_modules"));
  } catch (error) {
    removeBox(checkout, box);
    throw error;
  }
  return box;
}

/** Removes the worktree and its directory; prunes the worktree's record when `remove` could not. */
export function removeBox(checkout, box) {
  const removed = spawnSync("git", ["worktree", "remove", "--force", box.cwd], { cwd: checkout }).status === 0;
  try {
    rmSync(box.dir, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    // A directory something still writes into is left in the runner's tmp, which the runner
    // discards: never worth losing a report over (RELE-29, F2).
  }
  if (!removed) spawnSync("git", ["worktree", "prune"], { cwd: checkout });
}

/** One vitest process in its own box, reduced to the cases of `files`; a box that fails is a load error. */
export async function sandboxed(ctx, argv, files) {
  // Past the deadline no new process starts: the report is dropped anyway.
  if (ctx.expired()) return { load_error: true, cases: [] };
  let box;
  try {
    box = ctx.makeBox(ctx.cwd, ctx.head);
    const json = await ctx.exec(box.cwd, argv, ctx.timeout(), box.env);
    return reduceRun(json, realpathSync(box.cwd), files, ctx.detail === true);
  } catch {
    return { load_error: true, cases: [] };
  } finally {
    if (box !== undefined) ctx.removeBox(ctx.cwd, box);
  }
}

/** Every case of `files`, from one collection pass per file. */
async function collect(ctx, files) {
  const passes = await pool(files, ctx.limit, (file) => sandboxed(ctx, fill(ctx.template, file, MATCH_NOTHING), [file]));
  return { load_error: passes.some((p) => p.load_error), cases: unique(passes.flatMap((p) => p.cases)).filter(reportable) };
}

/**
 * One case, alone, as intake runs it. Every result with its case path counts (two cases with the
 * same path both run under `-t`, as at intake); none at all is a load error, never a pass.
 */
export async function isolated(ctx, c) {
  const run = await sandboxed(ctx, resolveCommand(ctx.template, c.file, casePath(c)), [c.file]);
  const matches = run.cases.filter((r) => casePath(r) === casePath(c));
  return { load_error: run.load_error || matches.length === 0, cases: matches };
}

/** One run of the report: the union of every case run alone. */
async function oneRun(ctx, cases, collectError) {
  const parts = await pool(cases, ctx.limit, (c) => isolated(ctx, c));
  return { load_error: collectError || parts.some((p) => p.load_error), cases: parts.flatMap((p) => p.cases) };
}

/** The three runs, or null when there are too many cases or the deadline passed. */
async function allRuns(ctx, files) {
  const found = await collect(ctx, files);
  if (found.cases.length > MAX_CASES) return null;
  const runs = [];
  // One run after the other: the order of the three is the order of the report.
  for (let i = 0; i < RUNS; i++) runs.push(await oneRun(ctx, found.cases, found.load_error));
  return ctx.expired() ? null : runs;
}

export function context(cwd, head, options) {
  const start = Date.now();
  const deadline = options.deadlineMs ?? DEADLINE_MS;
  const left = () => deadline - (Date.now() - start);
  return {
    cwd,
    head,
    template: commandTemplate(cwd),
    exec: options.exec ?? vitestJson,
    makeBox: options.makeBox ?? makeBox,
    removeBox: options.removeBox ?? removeBox,
    limit: options.limit ?? availableParallelism(),
    expired: () => left() <= 0,
    timeout: () => Math.max(1, Math.min(CASE_TIMEOUT_MS, left())),
  };
}

/**
 * The whole job: the report of `head` written to `out`. With no added test file nothing runs and
 * the runs carry no case. Ends normally whatever the tests say: a red run is a result, not a
 * failure of the job.
 */
export async function judge({ cwd, base, head, out, write, token = randomBytes(16).toString("hex"), ...options }) {
  const files = addedTestFiles(cwd, base, head);
  const runs = files.length === 0
    ? Array.from({ length: RUNS }, () => ({ load_error: false, cases: [] }))
    : await withStopCommands(write, token, () => allRuns(context(cwd, head, options), files));
  writeReport(out, runs === null ? null : reportText(buildReport(head, runs)), write);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { BASE_SHA, HEAD_SHA, REPORT_PATH } = process.env;
  if (!BASE_SHA || !HEAD_SHA || !REPORT_PATH) throw new Error("BASE_SHA, HEAD_SHA and REPORT_PATH are required");
  const write = (text) => process.stdout.write(text);
  await judge({ cwd: process.cwd(), base: BASE_SHA, head: HEAD_SHA, out: REPORT_PATH, write });
}
