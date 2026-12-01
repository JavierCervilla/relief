/**
 * The check-run names `.github/workflows/ci.yml` produces on a push to `main`, which is the commit
 * intake reads (`baseChecksProblem` on `base_sha`). A job that cannot be shown to produce a check
 * there with a known name is refused, with the reason, instead of guessed:
 * - a matrix job with no `${{ matrix.* }}` in its name: GitHub appends the matrix values to it, in
 *   a format not verified here, so the name is not pinned;
 * - a job with a job-level `if:`: the expression is not evaluated here, and a condition such as
 *   `github.event_name == 'pull_request'` keeps the job off `main`;
 * - every job, when the workflow does not run on every push to `main` (no `push` trigger, a branch
 *   filter without `main`, or a `paths`/`branches-ignore`/`tags` filter).
 * It reads only the shapes this repo's YAML uses; anything else throws rather than passing.
 */

export interface CiCheck {
  name: string;
  /** Why the name cannot be a required check, or null when it can. */
  refused: string | null;
}

interface Job {
  name: string;
  matrix: Map<string, string[]> | null;
  condition: string | null;
}

const TOP_KEY = /^[\w-]+:/;
const JOB_KEY = /^ {2}[\w-]+:\s*$/;
const JOB_NAME = /^ {4}name:\s*(.+?)\s*$/;
const JOB_IF = /^ {4}if:\s*(.+?)\s*$/;
const MATRIX = /^ {6}matrix:\s*$/;
const MATRIX_LIST = /^ {8}([\w-]+):\s*\[(.*)\]\s*$/;
const PLACEHOLDER = /\$\{\{\s*matrix\.([\w-]+)\s*\}\}/;
const unquote = (value: string): string => value.trim().replace(/^["']|["']$/g, "");

/** The lines of a top-level block (`on:`, `jobs:`), without its header. */
function block(lines: string[], key: string): string[] {
  const start = lines.findIndex((line) => line.startsWith(`${key}:`));
  if (start === -1) return [];
  const end = lines.findIndex((line, i) => i > start && TOP_KEY.test(line));
  return lines.slice(start + 1, end === -1 ? undefined : end);
}

/** Null when the workflow runs on every push to `main`, else why it does not. */
export function pushToMainProblem(lines: string[]): string | null {
  const on = block(lines, "on");
  const push = on.findIndex((line) => /^ {2}push:\s*$/.test(line));
  if (push === -1) return "the workflow has no `push` trigger, so no check runs on a main commit";
  const end = on.findIndex((line, i) => i > push && /^ {2}\S/.test(line));
  const filters = on.slice(push + 1, end === -1 ? undefined : end).filter((l) => /^ {4}\S/.test(l));
  for (const filter of filters) {
    const branches = /^ {4}branches:\s*\[(.*)\]\s*$/.exec(filter);
    if (branches?.[1] === undefined) return `push filter «${filter.trim()}» is not evaluated here`;
    if (!branches[1].split(",").map(unquote).includes("main")) return "push does not include main";
  }
  return null;
}

function readJobs(lines: string[]): Job[] {
  const jobs: Job[] = [];
  let current: Job | undefined;
  for (const line of block(lines, "jobs")) {
    if (JOB_KEY.test(line)) jobs.push((current = { name: "", matrix: null, condition: null }));
    if (current === undefined) continue;
    const name = JOB_NAME.exec(line);
    if (name?.[1] !== undefined) current.name = unquote(name[1]);
    const condition = JOB_IF.exec(line);
    if (condition?.[1] !== undefined) current.condition = condition[1];
    if (MATRIX.test(line)) current.matrix = new Map();
    const axis = MATRIX_LIST.exec(line);
    if (current.matrix && axis?.[1] !== undefined && axis[2] !== undefined) {
      current.matrix.set(axis[1], axis[2].split(",").map(unquote));
    }
  }
  return jobs;
}

/** A job's name with every `${{ matrix.X }}` expanded, one name per combination. */
function expand(name: string, matrix: Map<string, string[]>): string[] {
  const hit = PLACEHOLDER.exec(name);
  if (hit?.[1] === undefined) return [name];
  const values = matrix.get(hit[1]);
  if (values === undefined) throw new Error(`job name uses matrix.${hit[1]}, which has no inline list`);
  return values.flatMap((value) => expand(name.replace(hit[0], value), matrix));
}

function jobChecks(job: Job): CiCheck[] {
  if (job.condition !== null) {
    return [{ name: job.name, refused: `job-level if: ${job.condition} (not evaluated here)` }];
  }
  if (job.matrix === null) return [{ name: job.name, refused: null }];
  if (!PLACEHOLDER.test(job.name)) {
    return [{ name: job.name, refused: "matrix job named without ${{ matrix.* }}: GitHub appends the values" }];
  }
  return expand(job.name, job.matrix).map((name) => ({ name, refused: null }));
}

/** Every job's check-run names on a push to `main`, each with why it is refused, if it is. */
export function ciChecks(yaml: string): CiCheck[] {
  const lines = yaml.split("\n");
  const trigger = pushToMainProblem(lines);
  const checks = readJobs(lines).flatMap(jobChecks);
  return trigger === null ? checks : checks.map((check) => ({ ...check, refused: trigger }));
}
