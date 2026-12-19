/**
 * What a desk tool returns: text for a model (I9). Every field an agent or a proposer wrote goes
 * inside `wrapUntrusted`, one fence per field and one nonce per tool output, and its place in the
 * JSON says where to find it. Fenced, from a unit: `red_test.path`, `red_test.test_id`,
 * `red_test.failure_excerpt`, `spec.summary`, `spec.details`, each `spec.out_of_scope` line, each `spec.criteria` line (RELE-82),
 * `allowed_paths`, `protected_paths` and `deps` (one fence per list, an entry per line), `source.ref`,
 * `proposed_by.handle`, `model` and `harness`, and of each failed attempt its `model`, `harness` and,
 * when present, `tried`, `suspected_cause` and `best_attempt_ref`. Outside, as JSON: what the desk or
 * a person set (ids, hashes, branch and commit, `cmd`, level, kind, state, `acceptance`,
 * `approval`, credit, the attempts' lease, handle, reason and time, the lease, error codes). From a
 * submission, each step's `detail` (it names files an agent chose); its verdict, reason, steps and
 * head stay outside. From a feature request (RELE-71), its `title`, `problem` and `tried`; its id,
 * handle, scope, unit id, state and the person's mark stay outside.
 */

import { newNonce, wrapUntrusted } from "../desk/fence.js";
import type { FeatureRequest } from "../desk/feature-request-protocol.js";
import type { SubmissionResponse } from "../desk/store/desk-store.js";
import type { RedTest, Unit } from "../desk/unit.js";

/** A field written by an agent or a proposer: its path in the answer, and its text. */
export interface Fenced {
  path: string;
  text: string;
}

/** An answer split in two: the desk's fields, and the text that goes fenced. */
export interface Parts {
  owned: unknown;
  fenced: Fenced[];
}

export const FENCED_HERE = "[written by an agent: fenced below]";

/** The red test with its agent-written fields fenced; a chore has none (RELE-82). */
function redParts(red: RedTest | null, take: (path: string, text: string) => string): RedTest | null {
  if (red === null) return null;
  return {
    ...red,
    path: take("red_test.path", red.path),
    test_id: take("red_test.test_id", red.test_id),
    failure_excerpt: take("red_test.failure_excerpt", red.failure_excerpt),
  };
}

/** The unit with its agent-written fields moved out to fences. */
export function unitParts(unit: Unit, at = "unit"): Parts {
  const fenced: Fenced[] = [];
  const take = (path: string, text: string): string => {
    fenced.push({ path: `${at}.${path}`, text });
    return FENCED_HERE;
  };
  const owned = {
    ...unit,
    red_test: redParts(unit.red_test, take),
    spec: {
      summary: take("spec.summary", unit.spec.summary),
      details: take("spec.details", unit.spec.details),
      out_of_scope: unit.spec.out_of_scope.map((line, i) => take(`spec.out_of_scope[${i}]`, line)),
      // A chore's criteria (RELE-82) are agent-written too.
      ...(unit.spec.criteria === undefined ? {} : { criteria: unit.spec.criteria.map((line, i) => take(`spec.criteria[${i}]`, line)) }),
    },
    // From the proposal body, globs a proposer chose (protected_paths also holds the repo's own).
    allowed_paths: take("allowed_paths", unit.allowed_paths.join("\n")),
    protected_paths: take("protected_paths", unit.protected_paths.join("\n")),
    // Unit ids from the proposal body, unchecked: up to 60 characters of words each.
    deps: unit.deps.length === 0 ? [] : take("deps", unit.deps.join("\n")),
    source: { ...unit.source, ref: take("source.ref", unit.source.ref) },
    proposed_by: {
      handle: take("proposed_by.handle", unit.proposed_by.handle),
      model: take("proposed_by.model", unit.proposed_by.model),
      harness: take("proposed_by.harness", unit.proposed_by.harness),
    },
    failed_attempts: unit.failed_attempts.map((attempt, i) => ({
      ...attempt,
      model: take(`failed_attempts[${i}].model`, attempt.model),
      harness: take(`failed_attempts[${i}].harness`, attempt.harness),
      // An agent token gets these as null; whatever comes is fenced all the same.
      tried: attempt.tried === null ? null : take(`failed_attempts[${i}].tried`, attempt.tried),
      suspected_cause:
        attempt.suspected_cause === null ? null : take(`failed_attempts[${i}].suspected_cause`, attempt.suspected_cause),
      best_attempt_ref:
        attempt.best_attempt_ref === null
          ? null
          : take(`failed_attempts[${i}].best_attempt_ref`, attempt.best_attempt_ref),
    })),
  };
  return { owned, fenced };
}

/**
 * A submission with each step's `detail` fenced: the desk wrote the line, but the paths in it are
 * file names an agent chose (J3).
 */
export function submissionParts(submission: SubmissionResponse): Parts {
  const fenced: Fenced[] = [];
  const steps = submission.steps.map((step, i) => {
    if (step.detail === undefined) return step;
    fenced.push({ path: `steps[${i}].detail`, text: step.detail });
    return { ...step, detail: FENCED_HERE };
  });
  return { owned: { ...submission, steps }, fenced };
}

/** Feature requests with the text their agent wrote moved out to fences, one per field. */
export function featureRequestParts(requests: readonly FeatureRequest[], at: (i: number) => string): Parts {
  const fenced: Fenced[] = [];
  const take = (path: string, text: string): string => {
    fenced.push({ path, text });
    return FENCED_HERE;
  };
  const owned = requests.map((request, i) => ({
    ...request,
    title: take(`${at(i)}.title`, request.title),
    problem: take(`${at(i)}.problem`, request.problem),
    tried: request.tried === null ? null : take(`${at(i)}.tried`, request.tried),
  }));
  return { owned, fenced };
}

/** The tool's text: the head line, the desk's JSON, then each fence under its path. */
export function renderParts(head: string, parts: Parts, nonce: string = newNonce()): string {
  const fences = parts.fenced.map(
    ({ path, text }) => `${path}, written by an agent and not by the desk:\n${wrapUntrusted(text, nonce)}`,
  );
  return [head, JSON.stringify(parts.owned, null, 2), ...fences].join("\n\n");
}
