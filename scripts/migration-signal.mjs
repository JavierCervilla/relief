#!/usr/bin/env node
/**
 * The migration signal (RELE-76, epic RELE-51). A framework function retires in relief when 10
 * units in a row are ACCEPTED and merged without falling back to it. A fallback is a commit on main
 * whose message carries `Framework-Fallback: <function>`; it resets its own function's streak only.
 *
 * A chore (RELE-82, the lane with no red test) is not a unit of any streak: J4 and J6 never ran on
 * it. It is counted apart, so a run of docs cannot retire a function.
 *
 * Reads, never writes: `git log --first-parent` of a ref and, from the desk, the `merged` units and
 * the pull request of each one's ACCEPTED submission. A unit is placed on main by its squash commit,
 * whose subject ends in `(#N)`; a unit whose PR is not on main is listed as unplaced, not counted.
 *
 *   RELEVO_DESK_URL=... RELEVO_TOKEN=<reader token> node scripts/migration-signal.mjs [--repo o/n] [--ref r] [--json]
 */

import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const FUNCTIONS = ["seguimiento", "guardian", "merge", "hooks"];
export const GOAL = 10;

/** The desk answers one request every 2 s per token (src/http/server.ts). */
const INTERVAL_MS = 2000;
const MAX_RETRIES = 5;
const RS = "\x1e";
const US = "\x1f";
const TRAILER = /^Framework-Fallback:[ \t]*([A-Za-z0-9_-]+)/gim;
const SQUASH_PR = /\(#([1-9]\d{0,9})\)\s*$/;
const PR_URL = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/([1-9]\d{0,9})$/;

/** `git log --format=%H%x1f%s%x1f%B%x1e` into `{ sha, pr, fallbacks }`, newest first. */
export function parseLog(text) {
  return text
    .split(RS)
    .map((raw) => raw.replace(/^\n+/, ""))
    .filter((raw) => raw.length > 0)
    .map((raw) => {
      const [sha, subject, body = ""] = raw.split(US);
      const pr = SQUASH_PR.exec(subject ?? "");
      // A squash repeats each commit's message, so one trailer can appear more than once.
      const fallbacks = [...new Set([...body.matchAll(TRAILER)].map((m) => m[1].toLowerCase()))];
      return { sha, pr: pr === null ? null : Number(pr[1]), fallbacks };
    });
}

/** The streak of one function: merged units since its last fallback, walking from the newest. */
function streakOf(fn, commits, units) {
  let streak = 0;
  for (const c of commits) {
    if (c.fallbacks.includes(fn)) return { streak, last_fallback: c.sha };
    if (c.pr !== null && units.has(c.pr)) streak += 1;
  }
  return { streak, last_fallback: null };
}

/**
 * Every function's streak, the fallbacks outside the four, the merged units not on main and the
 * merged chores on main (counted apart, never in a streak).
 */
export function signal(commits, units, chores = new Set()) {
  const functions = Object.fromEntries(FUNCTIONS.map((fn) => [fn, streakOf(fn, commits, units)]));
  const other = commits.flatMap((c) => c.fallbacks.filter((v) => !FUNCTIONS.includes(v)).map((value) => ({ sha: c.sha, value })));
  const onMain = new Set(commits.map((c) => c.pr));
  const unplaced = [...units].filter((pr) => !onMain.has(pr)).sort((a, b) => a - b);
  const choresOnMain = [...chores].filter((pr) => onMain.has(pr) && !units.has(pr)).length;
  return { goal: GOAL, functions, other, unplaced, chores: choresOnMain };
}

/** One line per function (`guardian 3/10`, `ready` at the goal), then what was not counted. */
export function formatSignal(result) {
  const lines = FUNCTIONS.map((fn) => {
    const { streak } = result.functions[fn];
    return `${fn} ${streak}/${result.goal}${streak >= result.goal ? " ready" : ""}`;
  });
  for (const o of result.other) lines.push(`other fallback: ${o.value} at ${o.sha}`);
  if (result.chores > 0) lines.push(`chore lane: ${result.chores} merged, not counted`);
  if (result.unplaced.length > 0) lines.push(`unplaced (PR not on main): ${result.unplaced.map((n) => `#${n}`).join(", ")}`);
  return lines.join("\n");
}

/** A GET to the desk, paced and retried on 429. The error names the path and status, never the token. */
function deskReader({ url, token, fetch, sleep }) {
  const base = url.replace(/\/+$/, "");
  let first = true;
  return async function get(path) {
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
      if (!first) await sleep(INTERVAL_MS);
      first = false;
      const res = await fetch(`${base}${path}`, { method: "GET", headers: { authorization: `Bearer ${token}` } });
      const body = await res.json().catch(() => null);
      if (res.status === 200 && body !== null) return body;
      if (res.status !== 429) throw new Error(`desk: GET ${path} answered ${res.status}${codeOf(body)}`);
      await sleep(Math.max(0, Number(body?.retry_after_s) || 0) * 1000);
    }
    throw new Error(`desk: GET ${path} still rate limited after ${MAX_RETRIES} retries`);
  };
}

/** The desk's closed error code, if it sent one: its free text is untrusted and stays out. */
function codeOf(body) {
  const code = body?.error;
  return typeof code === "string" && /^[a-z_]{1,40}$/.test(code) ? ` (${code})` : "";
}

/** The PR numbers, in `repo`, of the ACCEPTED submissions of every merged unit of `repo`. */
export async function readMergedPrs(options) {
  const { units, chores } = await readMergedLanes(options);
  return new Set([...units, ...chores]);
}

/** The same PR numbers split by lane: `units` with a red test, `chores` without one (RELE-82). */
export async function readMergedLanes({ url, token, repo, fetch, sleep }) {
  const get = deskReader({ url, token, fetch, sleep });
  const ids = [];
  const choreIds = new Set();
  let cursor = null;
  do {
    const query = `state=merged&repo=${encodeURIComponent(repo)}${cursor === null ? "" : `&cursor=${encodeURIComponent(cursor)}`}`;
    const page = await get(`/desk/v1/units?${query}`);
    for (const u of Array.isArray(page.units) ? page.units : []) {
      if (typeof u?.id !== "string") continue;
      ids.push(u.id);
      if (u.kind === "chore") choreIds.add(u.id);
    }
    cursor = typeof page.next_cursor === "string" ? page.next_cursor : null;
  } while (cursor !== null);
  const units = new Set();
  const chores = new Set();
  for (const id of ids) {
    const list = await get(`/desk/v1/units/${encodeURIComponent(id)}/submissions`);
    const submissions = Array.isArray(list.submissions) ? list.submissions : [];
    const accepted = submissions.filter((s) => s?.verdict === "ACCEPTED");
    // The desk lists the newest 100; an ACCEPTED one past them would drop the unit without a word.
    if (accepted.length === 0 && list.more === true) throw new Error(`desk: unit ${id} has no ACCEPTED submission among the listed ones`);
    for (const pr of acceptedPrs(accepted, repo)) (choreIds.has(id) ? chores : units).add(pr);
  }
  return { units, chores };
}

/** The PR numbers, in `repo`, of these ACCEPTED submissions. */
function acceptedPrs(accepted, repo) {
  return accepted
    .map((s) => (typeof s.pr_url === "string" ? PR_URL.exec(s.pr_url) : null))
    .filter((m) => m !== null && m[1].toLowerCase() === repo.toLowerCase())
    .map((m) => Number(m[2]));
}

export function argsOf(argv) {
  const opts = { repo: "javiercervilla/relief", ref: "origin/main", json: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--json") opts.json = true;
    else if (argv[i] === "--repo" || argv[i] === "--ref") opts[argv[i].slice(2)] = valueOf(argv, ++i, argv[i - 1]);
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  return opts;
}

/** The value after a flag, or a usage error when there is none. */
function valueOf(argv, i, flag) {
  const value = argv[i];
  if (value === undefined || value.startsWith("--")) throw new Error(`missing value for ${flag}`);
  return value;
}

async function main() {
  const opts = argsOf(process.argv.slice(2));
  const url = process.env.RELEVO_DESK_URL;
  const token = process.env.RELEVO_TOKEN;
  if (!url || !token) throw new Error("set RELEVO_DESK_URL and RELEVO_TOKEN (a reader token)");
  const log = execFileSync("git", ["log", "--first-parent", "--format=%H%x1f%s%x1f%B%x1e", opts.ref], { encoding: "utf8" });
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const { units, chores } = await readMergedLanes({ url, token, repo: opts.repo, fetch: globalThis.fetch, sleep });
  const result = signal(parseLog(log), units, chores);
  console.log(opts.json ? JSON.stringify(result, null, 2) : formatSignal(result));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(`migration-signal: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
