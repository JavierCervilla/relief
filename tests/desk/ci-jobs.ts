/**
 * The check-run names `.github/workflows/ci.yml` produces on a push to `main`, which is the commit
 * intake reads (`baseChecksProblem` on `base_sha`). The workflow is read with a real YAML parser
 * (RELE-26: three rounds of a hand-written reader each met a shape that fooled it) and the reasoning
 * runs over the parsed tree. A job that cannot be shown to produce a check there, with a known name,
 * is refused with the reason instead of guessed:
 * - a job with its own `if:`: the expression is not evaluated here, and a condition such as
 *   `github.event_name == 'pull_request'` keeps the job off `main`;
 * - a job whose `needs`, followed transitively, reaches a job with `if:`: it is skipped with it;
 * - every job, when some `needs` form a cycle: the workflow is invalid and nothing runs;
 * - a job that calls a reusable workflow (`uses:`): GitHub names its checks `<job> / <called job>`;
 * - a matrix with `include`/`exclude`, or one that is not a map of value lists: the combinations
 *   GitHub runs are not computed here;
 * - a matrix job with no `${{ matrix.* }}` in its name: GitHub appends the matrix values to it, in
 *   a format not verified here;
 * - every job, when the workflow does not run on every push to `main`: no `push` trigger, a filter
 *   other than `branches`, a negated (`!`) or glob pattern, or a branch list without `main`.
 * A document the parser reports errors or warnings for throws, and so does one with a YAML merge key (`<<`):
 * what it merges (an `if:`, a name) is not evaluated here.
 */

import { isScalar, parseDocument, visit, type Document } from "yaml";

export interface CiCheck {
  name: string;
  /** Why the name cannot be a required check, or null when it can. */
  refused: string | null;
}

type Tree = Record<string, unknown>;

const PLACEHOLDER = /\$\{\{\s*matrix\.([\w-]+)\s*\}\}/;
const EXPRESSION = /\$\{\{/;
const MATCHES_EVERY_BRANCH = new Set(["*", "**"]);
const isTree = (value: unknown): value is Tree =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** `on` as a map of event to its settings, from its string, list or map form; null if none of them. */
function events(on: unknown): Tree | null {
  if (typeof on === "string") return { [on]: null };
  if (Array.isArray(on) && on.every((e) => typeof e === "string")) {
    return Object.fromEntries(on.map((e: string) => [e, null]));
  }
  return isTree(on) ? on : null;
}

function branchesProblem(branches: unknown): string | null {
  if (!Array.isArray(branches) || !branches.every((b) => typeof b === "string")) {
    return "push branches is not a list of patterns";
  }
  if (branches.some((b: string) => b.startsWith("!"))) return "a negated (!) push branch pattern is not evaluated here";
  if (branches.some((b: string) => b === "main" || MATCHES_EVERY_BRANCH.has(b))) return null;
  if (branches.some((b: string) => /[*?+[\]]/.test(b))) return "a glob push branch pattern is not evaluated here";
  return "push does not include main";
}

/** Null when the workflow runs on every push to `main`, else why it does not. */
export function pushToMainProblem(on: unknown): string | null {
  const triggers = events(on);
  if (triggers === null) return "`on` is not a string, a list or a map";
  if (!("push" in triggers)) return "the workflow has no `push` trigger, so no check runs on a main commit";
  const push = triggers["push"];
  if (push === null || push === undefined) return null;
  if (!isTree(push)) return "the push trigger is not a map";
  const other = Object.keys(push).find((key) => key !== "branches");
  if (other !== undefined) return `push filter «${other}» is not evaluated here`;
  return branchesProblem(push["branches"]);
}

const needsOf = (job: unknown): string[] => {
  const needs = isTree(job) ? job["needs"] : undefined;
  if (needs === undefined) return [];
  return (Array.isArray(needs) ? needs : [needs]).map(String);
};

/** The first job reached through `needs` (transitively) that has its own `if:`, or why it is unknown. */
function conditionalNeed(jobs: Tree, id: string): string | null {
  const seen = new Set<string>([id]);
  const queue = needsOf(jobs[id]);
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    if (seen.has(next)) continue;
    seen.add(next);
    const job = jobs[next];
    if (!isTree(job)) return `needs «${next}», which is not a job of the workflow`;
    if ("if" in job) return `needs «${next}», which has a job-level if`;
    queue.push(...needsOf(job));
  }
  return null;
}

/** Whether `id` needs itself, through other jobs or not. */
function needsItself(jobs: Tree, id: string): boolean {
  const seen = new Set<string>();
  const queue = needsOf(jobs[id]);
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    if (next === id) return true;
    if (seen.has(next)) continue;
    seen.add(next);
    queue.push(...needsOf(jobs[next]));
  }
  return false;
}

/** Null when the workflow is one GitHub runs on every push to `main`, else why no job of it counts. */
function workflowProblem(workflow: Tree, jobs: Tree): string | null {
  const cycle = Object.keys(jobs).find((id) => needsItself(jobs, id));
  if (cycle !== undefined) return `«${cycle}» needs itself: a cycle makes the workflow invalid`;
  return pushToMainProblem(workflow["on"]);
}

/** Whether some map of the document has a YAML merge key, which the parser keeps as a plain `<<` key. */
function hasMergeKey(doc: Document.Parsed): boolean {
  let found = false;
  visit(doc, {
    Pair: (_, pair) => {
      if (!isScalar(pair.key) || pair.key.value !== "<<") return undefined;
      found = true;
      return visit.BREAK;
    },
  });
  return found;
}

/** The matrix axes as lists of scalars, or why the matrix is not understood. */
function matrixAxes(matrix: unknown): Map<string, string[]> | string {
  if (!isTree(matrix)) return "the matrix is not a map (an expression is not evaluated here)";
  if ("include" in matrix || "exclude" in matrix) return "matrix include/exclude is not evaluated here";
  const axes = new Map<string, string[]>();
  for (const [axis, values] of Object.entries(matrix)) {
    if (!Array.isArray(values) || values.some((v) => isTree(v) || Array.isArray(v))) {
      return `matrix axis «${axis}» is not a list of values`;
    }
    axes.set(axis, values.map(String));
  }
  return axes;
}

/** A name with every `${{ matrix.X }}` expanded, one per combination; null if an axis is missing. */
function expand(name: string, axes: Map<string, string[]>): string[] | null {
  const hit = PLACEHOLDER.exec(name);
  if (hit?.[1] === undefined) return [name];
  const values = axes.get(hit[1]);
  if (values === undefined) return null;
  const names = values.map((value) => expand(name.replace(hit[0], value), axes));
  return names.some((n) => n === null) ? null : names.flat() as string[];
}

const refuse = (name: string, refused: string): CiCheck[] => [{ name, refused }];

function matrixChecks(name: string, matrix: unknown): CiCheck[] {
  const axes = matrixAxes(matrix);
  if (typeof axes === "string") return refuse(name, axes);
  if (!PLACEHOLDER.test(name)) {
    return refuse(name, "matrix job named without ${{ matrix.* }}: GitHub appends the values");
  }
  const names = expand(name, axes);
  if (names === null) return refuse(name, "the name uses a matrix axis the matrix does not list");
  if (names.some((n) => EXPRESSION.test(n))) return refuse(name, "an expression in the name is not evaluated here");
  return names.map((n) => ({ name: n, refused: null }));
}

function jobChecks(jobs: Tree, id: string): CiCheck[] {
  const job = jobs[id];
  if (!isTree(job)) return refuse(id, "the job is not a map");
  const name = job["name"] ?? id;
  if (typeof name !== "string") return refuse(id, "the job name is not a string");
  if ("if" in job) return refuse(name, `job-level if: ${String(job["if"])} (not evaluated here)`);
  if ("uses" in job) return refuse(name, "a reusable workflow: GitHub names its checks «<job> / <called job>»");
  const need = conditionalNeed(jobs, id);
  if (need !== null) return refuse(name, need);
  const strategy = job["strategy"];
  if (isTree(strategy) && "matrix" in strategy) return matrixChecks(name, strategy["matrix"]);
  if (EXPRESSION.test(name)) return refuse(name, "an expression in the name is not evaluated here");
  return [{ name, refused: null }];
}

/** Every job's check-run names on a push to `main`, each with why it is refused, if it is. */
export function ciChecks(yaml: string): CiCheck[] {
  const doc = parseDocument(yaml);
  const problems = [...doc.errors, ...doc.warnings];
  if (problems.length > 0) throw new Error(`ci.yml does not parse cleanly: ${problems[0]?.message ?? ""}`);
  if (hasMergeKey(doc)) throw new Error("ci.yml has a YAML merge key (<<), which is not evaluated here");
  const workflow: unknown = doc.toJS();
  if (!isTree(workflow) || !isTree(workflow["jobs"])) throw new Error("ci.yml has no jobs map");
  const jobs = workflow["jobs"];
  const problem = workflowProblem(workflow, jobs);
  const checks = Object.keys(jobs).flatMap((id) => jobChecks(jobs, id));
  return problem === null ? checks : checks.map((check) => ({ ...check, refused: problem }));
}
