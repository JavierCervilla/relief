/**
 * J5, the acceptance checks (design doc RELE-4 §4): every check of `unit.acceptance.checks` (frozen
 * when the unit was approved), its latest run on the submission's `head_sha`, must be `success`. Any
 * other finished conclusion is red (`skipped` and `neutral` too): REJECTED ci_red when that check is
 * green on `main`, FAULT base_red when it is not (the base is broken, not the fix). A red decides
 * before a cancelled run, and a cancelled run before one still running.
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

async function redOutcome(unit: Unit, reds: readonly string[], checks: ChecksPort): Promise<LaterOutcome> {
  const onMain = await checks.conclusions(unit.repo, "main", reds);
  const ours = reds.find((name) => onMain[name] === "success");
  if (ours !== undefined) return { reason: "ci_red", detail: `check not green on head_sha: ${ours}` };
  return fault("base_red", `check red on main too: ${reds[0] ?? ""}`);
}

export async function checksStep(unit: Unit, headSha: string, checks: ChecksPort): Promise<LaterOutcome> {
  const names = unit.acceptance.checks;
  const got = await checks.conclusions(unit.repo, headSha, names);
  const conclusion = (name: string): string | null => got[name] ?? null;
  const reds = names.filter((name) => isRed(conclusion(name)));
  if (reds.length > 0) return redOutcome(unit, reds, checks);
  const cancelled = names.find((name) => CANCELLED.has(conclusion(name)));
  if (cancelled !== undefined) return fault("job_cancelled", `check cancelled: ${cancelled}`);
  return names.some((name) => WAITING.has(conclusion(name))) ? "pending" : "pass";
}
