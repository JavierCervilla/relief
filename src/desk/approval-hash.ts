/**
 * The approval hash (I2, design doc RELE-4 §1, §5): what a human approves is bound to a sha256 of
 * the unit's content. Change any field below and the hash changes, so an old approval no longer
 * publishes it. The unit `id` is in it, so two proposals of the same commit never share a hash, and
 * so is `failure_excerpt`, which is literally what the human reads. `state`, `failed_attempts`,
 * `approval`, `source`, `proposed_by` and the derived `unit_branch` and `credit_weight` are not.
 */

import { createHash } from "node:crypto";

import type { RedTest, Unit } from "./unit.js";

/**
 * JSON with object keys sorted by UTF-16 code unit at every depth; arrays keep their order (it is
 * content). Equal values give equal text in any process and any Node version.
 */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const entries = Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
    return `{${entries.join(",")}}`;
  }
  const text = JSON.stringify(value) as string | undefined;
  if (text === undefined) throw new TypeError(`not representable in JSON: ${typeof value}`);
  return text;
}

/** The red test's approved fields; a chore has none (RELE-82), and its criteria are in `spec`. */
function redContent(red: RedTest | null): Record<string, unknown> | null {
  if (red === null) return null;
  const { path, test_id, cmd, failure_hash, failure_excerpt } = red;
  return { path, test_id, cmd, failure_hash, failure_excerpt };
}

/** The fields a human approves, and only those. */
export function approvedContent(unit: Unit): Record<string, unknown> {
  return {
    id: unit.id,
    unit_commit: unit.unit_commit,
    red_test: redContent(unit.red_test),
    spec: unit.spec,
    allowed_paths: unit.allowed_paths,
    protected_paths: unit.protected_paths,
    acceptance: unit.acceptance,
    level: unit.level,
    kind: unit.kind,
    deps: unit.deps,
    repo: unit.repo,
    base_sha: unit.base_sha,
  };
}

export function approvalHash(unit: Unit): string {
  return createHash("sha256").update(canonicalJson(approvedContent(unit)), "utf8").digest("hex");
}
