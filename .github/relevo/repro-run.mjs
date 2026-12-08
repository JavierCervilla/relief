#!/usr/bin/env node
/**
 * The `relevo-repro` job (RELE-29): re-runs the repros an adversary delivered on a `repro_commit`
 * and writes one `relevo.repro-report/v1` report (src/desk/judge/repro-report.ts) to `REPORT_PATH`.
 * The next workflow step uploads it as the `relevo-repro-report` artifact of the run, which the
 * desk's J6 reads by `repro_commit`.
 *
 * The repros are the test files `repro_commit` adds over its parent (the submission's head): the new
 * repros and the unit's ratchet. Every case runs alone, three times on the head (`repro_commit`) and
 * three times on the base, the merge base of `repro_commit` and `main` with the same files taken
 * from `repro_commit` and committed on top of it (`reproOnBase`, built once before any process
 * runs; when it cannot be built there is no report). The isolation is judge-run.mjs's (RELE-28),
 * reused, not rewritten: one collection pass per file and one process per case, each in its own
 * throwaway worktree with the checkout's `node_modules` linked in and an empty `HOME` and `TMPDIR`,
 * under `::stop-commands::`.
 * Its residual risk is the same, and so is the accepted risk A2: the code can forge the report.
 *
 * A run names the files that failed to load (`load_errors`), never one flag for the run (H1). Each
 * case also carries its duration and the head of its failure output when vitest gave them (RELE-30):
 * the desk keeps them for a disputed repro, for the person who decides it. Each
 * side collects its own cases: a file whose collection pass fails on a side is a load error of every
 * run of that side, and one whose case process leaves no report or selects no case (a hang past
 * the case timeout too) is a load error of that run.
 *
 * Usage (CI): REPRO_COMMIT=<sha> REPORT_PATH=<file> [MAIN_REF=origin/main] node .github/relevo/repro-run.mjs
 */

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  addedTestFiles,
  context,
  fill,
  git,
  isolated,
  makeBox,
  MATCH_NOTHING,
  MAX_CASES,
  pool,
  reportable,
  reportablePath,
  reportText,
  RUNS,
  sandboxed,
  unique,
  withStopCommands,
} from "./judge-run.mjs";

export const SCHEMA = "relevo.repro-report/v1";
/** `MAX_LOAD_ERRORS` of repro-report.ts: more repro files than this and no report. */
export const MAX_FILES = 50;
/**
 * Both sides together stop here and leave no report. Twice judge-run's 10 minutes, for twice the
 * runs; with about a minute of install the worst case is about 21 minutes, under 60 % of the job's 40.
 */
export const DEADLINE_MS = 20 * 60_000;
export const MAIN_REF = "origin/main";

/** Who makes the base's repro commit: fixed, so no identity of the runner's git config is needed. */
const IDENTITY = {
  GIT_AUTHOR_NAME: "relevo-repro",
  GIT_AUTHOR_EMAIL: "relevo-repro@invalid",
  GIT_COMMITTER_NAME: "relevo-repro",
  GIT_COMMITTER_EMAIL: "relevo-repro@invalid",
};

function gitIn(cwd, args, env, input) {
  const run = spawnSync("git", args, { cwd, env, input, encoding: "utf8" });
  if (run.status !== 0) throw new Error(`git ${args[0]} failed: ${run.stderr}`);
  return run.stdout.trim();
}

/**
 * The commit every base box checks out: the base's tree with the repro files as `repro` has them
 * (same blobs, same modes), committed on top of the base, as `repro` is committed on top of the
 * head. Both sides then see a clean tree with the repros tracked, so a repro that reads `git status`
 * or the index sees the same state on each (RELE-29, F1: staged on the base and committed on the
 * head, a break read as a dispute). Built with plumbing in a throwaway index: no hook runs, nothing
 * is signed, the checkout's own index is not touched. What still differs between the boxes: HEAD's
 * sha, its parent, and the commit's author and dates.
 */
export function reproOnBase(checkout, base, repro, files) {
  const dir = mkdtempSync(join(tmpdir(), "relevo-repro-index-"));
  const env = { ...process.env, ...IDENTITY, GIT_INDEX_FILE: join(dir, "index") };
  try {
    gitIn(checkout, ["read-tree", base], env);
    // ls-tree prints exactly the records --index-info reads: mode, type, blob and path.
    const entries = gitIn(checkout, ["ls-tree", "-z", repro, "--", ...files], env);
    gitIn(checkout, ["update-index", "-z", "--index-info"], env, entries);
    const tree = gitIn(checkout, ["write-tree"], env);
    const message = "relevo-repro: the repros on the base";
    return gitIn(checkout, ["commit-tree", "--no-gpg-sign", tree, "-p", base, "-m", message], env);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * A clean copy of the base for one vitest process: `makeBox` at `commit`, the `reproOnBase` the job
 * built before any process ran (built here, once, when none is given). The paths passed
 * `reportablePath`: no character git reads as pathspec magic.
 */
export function makeBaseBox(repro, files, commit = null) {
  return (checkout, base) => makeBox(checkout, (commit ??= reproOnBase(checkout, base, repro, files)));
}

/** One run of one side: every case alone; the files of a process that failed are its load errors. */
async function oneRun(ctx, files, cases, unloaded) {
  const parts = await pool(cases, ctx.limit, (c) => isolated(ctx, c));
  const failed = new Set(unloaded);
  parts.forEach((part, i) => {
    if (part.load_error) failed.add(cases[i].file);
  });
  return { load_errors: files.filter((file) => failed.has(file)), cases: parts.flatMap((p) => p.cases) };
}

/** The three runs of one side, or null when it has too many cases. */
async function sideRuns(ctx, files) {
  const passes = await pool(files, ctx.limit, (file) => sandboxed(ctx, fill(ctx.template, file, MATCH_NOTHING), [file]));
  const unloaded = files.filter((_, i) => passes[i].load_error);
  const cases = unique(passes.flatMap((p) => p.cases)).filter((c) => reportable(c) && !unloaded.includes(c.file));
  if (cases.length > MAX_CASES) return null;
  const runs = [];
  // One run after the other: the order of the three is the order of the report.
  for (let i = 0; i < RUNS; i++) runs.push(await oneRun(ctx, files, cases, unloaded));
  return runs;
}

/** Both sides, or null when a side has too many cases or the shared deadline passed. */
async function bothSides(ctx, repro, base, files) {
  const head = await sideRuns(ctx, files);
  if (head === null) return null;
  const baseCtx = { ...ctx, head: base, makeBox: ctx.makeBaseBox(repro, files, ctx.baseCommit) };
  const baseRuns = await sideRuns(baseCtx, files);
  return baseRuns === null || ctx.expired() ? null : { head, base: baseRuns };
}

export const buildReport = (repro, base, runs) => ({
  schema: SCHEMA,
  repro_commit: repro,
  base_sha: base,
  head_runs: runs.head,
  base_runs: runs.base,
});

/** Writes the report to `out`, or leaves nothing there; whatever was planted at `out` goes first. */
function writeReport(out, text, write) {
  rmSync(out, { recursive: true, force: true });
  if (text === null) {
    write("relevo-repro: no report written (too many files or cases, past the deadline or too large)\n");
    return;
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, text);
}

const emptyRuns = () => Array.from({ length: RUNS }, () => ({ load_errors: [], cases: [] }));

/**
 * The whole job: the report of `repro` written to `out`. Ends normally whatever the repros say: a
 * red run is a result, not a failure of the job. A git error (no parent, no merge base, a base the
 * repros cannot be committed on) throws and leaves no report, not even one an earlier run left at
 * `out`: the desk reads FAULT no_test_report, which a new run can clear. A base that failed per
 * process instead would read as load errors on the base, and a red repro as a dispute that waits for
 * a person for good.
 */
export async function reproRun({ cwd, repro, mainRef = MAIN_REF, out, write, token = randomBytes(16).toString("hex"), ...options }) {
  rmSync(out, { recursive: true, force: true });
  const base = git(cwd, ["merge-base", repro, mainRef]).trim();
  const files = addedTestFiles(cwd, `${repro}^`, repro).filter(reportablePath);
  // detail: each case also carries its duration and the head of its failure output (RELE-30).
  const ctx = { ...context(cwd, repro, { deadlineMs: DEADLINE_MS, ...options }), makeBaseBox: options.makeBaseBox ?? makeBaseBox, detail: true };
  let runs = null;
  if (files.length === 0) runs = { head: emptyRuns(), base: emptyRuns() };
  else if (files.length <= MAX_FILES) {
    // Before any process runs, so it fails as a whole or not at all.
    ctx.baseCommit = reproOnBase(cwd, base, repro, files);
    runs = await withStopCommands(write, token, () => bothSides(ctx, repro, base, files));
  }
  writeReport(out, runs === null ? null : reportText(buildReport(repro, base, runs)), write);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { REPRO_COMMIT, REPORT_PATH, MAIN_REF: mainRef } = process.env;
  if (!REPRO_COMMIT || !REPORT_PATH) throw new Error("REPRO_COMMIT and REPORT_PATH are required");
  const write = (text) => process.stdout.write(text);
  await reproRun({ cwd: process.cwd(), repro: REPRO_COMMIT, mainRef: mainRef || MAIN_REF, out: REPORT_PATH, write });
}
