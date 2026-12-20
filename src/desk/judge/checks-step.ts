/**
 * J5, the acceptance checks (design doc RELE-4 §4): every check of `unit.acceptance.checks` (frozen
 * when the unit was approved), its latest run on the submission's `head_sha`, must be `success`. Any
 * other finished conclusion is red (`skipped` and `neutral` too): REJECTED ci_red when one red check
 * is green on the repo's default branch (RELE-62), FAULT base_red when every red check is red there too (the same red set: the
 * base is broken, not the fix). While a red check's run on that branch has not finished (or was cancelled),
 * J5 stays `pending`, and the judge's deadline bounds the wait (runner_lost). A red decides before a
 * cancelled run, and a cancelled run before one still running; a check skipped because a check it
 * needs was cancelled (`NEEDS`) is not red, since it was skipped behind the cancellation. Before
 * ci_red, the red check's workflow run is rerun once (RELE-61, `ChecksPort.retryRed`): J5 stays `pending` while that run
 * still has jobs going and while its rerun runs, and charges only the red of a run already retried.
 *
 * `gate_red` is never emitted: `desk.config.json` does not tell gates from tests, and a rule built on
 * a check's name would be invented.
 */

import type { ChecksPort } from "../ports.js";
import type { Unit } from "../unit.js";
import { fault, type LaterOutcome } from "./red.js";
import { CANCELLED, WAITING } from "./red-step.js";

const isRed = (conclusion: string | null): boolean =>
  conclusion !== "success" && !WAITING.has(conclusion) && !CANCELLED.has(conclusion);

/**
 * The required checks a required check waits for in its workflow (`needs` in `.github/workflows/ci.yml`):
 * when one of them is cancelled, GitHub skips the check behind it. Only that skip is the cancellation's
 * shadow; a check skipped in another workflow is still red.
 */
const NEEDS: Readonly<Record<string, readonly string[]>> = {
  "Gate · mutation battery (all shards)": ["Gate · typecheck + lint + tests"],
};

async function redOutcome(unit: Unit, headSha: string, reds: readonly string[], checks: ChecksPort): Promise<LaterOutcome> {
  const base = await checks.baseBranch(unit.repo);
  const onBase = await checks.conclusions(unit.repo, base, reds);
  const ours = reds.find((name) => onBase[name] === "success");
  if (ours !== undefined) {
    if ((await checks.retryRed(unit.repo, headSha, ours)) !== "spent") return "pending";
    return { reason: "ci_red", detail: `check not green on head_sha: ${ours}` };
  }
  if (!reds.every((name) => isRed(onBase[name] ?? null))) return "pending";
  return fault("base_red", `check red on ${base} too: ${reds[0] ?? ""}`);
}

/**
 * The checks as J5 reads them once the judge's deadline has passed: a run on the default branch that
 * never finished no longer excuses a finished red on the head. It reads as green, so that red is
 * charged as ci_red, never turned into FAULT runner_lost. The head's own runs read as they are: a head
 * with no finished run is still runner_lost, and so is a first red whose rerun has not run (RELE-61
 * charges only the red of a run already retried).
 */
export function atDeadline(checks: ChecksPort): ChecksPort {
  const settled = (c: string | null): string | null => (WAITING.has(c) || CANCELLED.has(c) ? "success" : c);
  return {
    baseBranch: (repo) => checks.baseBranch(repo),
    conclusions: async (repo, sha, names) => {
      const got = await checks.conclusions(repo, sha, names);
      if (sha !== (await checks.baseBranch(repo))) return got;
      return Object.fromEntries(names.map((name) => [name, settled(got[name] ?? null)]));
    },
    judgeReport: (repo, sha) => checks.judgeReport(repo, sha),
    retryRed: (repo, sha, name) => checks.retryRed(repo, sha, name),
    reproReport: (repo, sha) => checks.reproReport(repo, sha),
  };
}

export async function checksStep(unit: Unit, headSha: string, checks: ChecksPort): Promise<LaterOutcome> {
  const names = unit.acceptance.checks;
  const got = await checks.conclusions(unit.repo, headSha, names);
  const conclusion = (name: string): string | null => got[name] ?? null;
  const behind = (name: string): boolean =>
    conclusion(name) === "skipped" && (NEEDS[name] ?? []).some((need) => CANCELLED.has(conclusion(need)));
  const reds = names.filter((name) => isRed(conclusion(name)) && !behind(name));
  if (reds.length > 0) return redOutcome(unit, headSha, reds, checks);
  const cancelled = names.find((name) => CANCELLED.has(conclusion(name)));
  if (cancelled !== undefined) return fault("job_cancelled", `check cancelled: ${cancelled}`);
  return names.some((name) => WAITING.has(conclusion(name))) ? "pending" : "pass";
}
