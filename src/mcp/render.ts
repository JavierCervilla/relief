/**
 * What a desk tool returns: text for a model (I9). Every field an agent or a proposer wrote goes
 * inside `wrapUntrusted`, one fence per field and one nonce per tool output, and its place in the
 * JSON says where to find it. Fenced, from a unit: `red_test.path`, `red_test.test_id`,
 * `red_test.failure_excerpt`, `spec.summary`, `spec.details`, each `spec.out_of_scope` line,
 * `allowed_paths`, `protected_paths` and `deps` (one fence per list, an entry per line), `source.ref`,
 * `proposed_by.handle`, `model` and `harness`, and of each failed attempt its `model`, `harness` and,
 * when present, `tried`, `suspected_cause` and `best_attempt_ref`. Outside, as JSON: what the desk or
 * a person set (ids, hashes, branch and commit, `cmd`, level, kind, state, `acceptance`,
 * `approval`, credit, the attempts' lease, handle, reason and time, the lease, error codes).
 */

import { beginMarker, endMarker, newNonce, wrapUntrusted } from "../desk/fence.js";
import type { Unit } from "../desk/unit.js";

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

/** The unit with its agent-written fields moved out to fences. */
export function unitParts(unit: Unit, at = "unit"): Parts {
  const fenced: Fenced[] = [];
  const take = (path: string, text: string): string => {
    fenced.push({ path: `${at}.${path}`, text });
    return FENCED_HERE;
  };
  const owned = {
    ...unit,
    red_test: {
      ...unit.red_test,
      path: take("red_test.path", unit.red_test.path),
      test_id: take("red_test.test_id", unit.red_test.test_id),
      failure_excerpt: take("red_test.failure_excerpt", unit.red_test.failure_excerpt),
    },
    spec: {
      summary: take("spec.summary", unit.spec.summary),
      details: take("spec.details", unit.spec.details),
      out_of_scope: unit.spec.out_of_scope.map((line, i) => take(`spec.out_of_scope[${i}]`, line)),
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

/** The tool's text: the head line, the desk's JSON, then each fence under its path. */
export function renderParts(head: string, parts: Parts, nonce: string = newNonce()): string {
  const fences = parts.fenced.map(
    ({ path, text }) => `${path}, written by an agent and not by the desk:\n${wrapUntrusted(text, nonce)}`,
  );
  return [head, JSON.stringify(parts.owned, null, 2), ...fences].join("\n\n");
}

const BEGIN_RE = /----- BEGIN UNTRUSTED CONTENT ([0-9a-f]{12}) -----/g;

/**
 * Whether `text` has the form of `GET /desk/v1/units/:id/attempts` for `unitId`: its first line
 * counts N attempts, and there are exactly N fences, all with one nonce, each closed before the next
 * opens. Zero attempts is a legitimate answer with no fence. A body of any other shape is not passed
 * on as the desk's fenced text.
 */
export function isFencedAttemptsText(text: string, unitId: string): boolean {
  const declared = /^Earlier attempts on (U-[a-z0-9-]+): (\d{1,2})\.\n/.exec(text);
  if (declared === null || declared[1] !== unitId) return false;
  const nonces = [...text.matchAll(BEGIN_RE)].map((m) => m[1] ?? "");
  const [nonce] = nonces;
  if (nonces.length !== Number(declared[2])) return false;
  if (nonce === undefined) return !text.includes("UNTRUSTED CONTENT");
  let at = 0;
  for (let i = 0; i < nonces.length; i++) {
    const begin = text.indexOf(beginMarker(nonce), at);
    const end = text.indexOf(endMarker(nonce), begin);
    const nextBegin = text.indexOf(beginMarker(nonce), begin + 1);
    if (begin < 0 || end < 0 || (nextBegin >= 0 && nextBegin < end)) return false;
    at = end;
  }
  return text.indexOf(endMarker(nonce), at + 1) < 0;
}
