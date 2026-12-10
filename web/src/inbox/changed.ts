/**
 * What changed in a unit between the version a person read and the one
 * the desk holds now (`409 stale_hash`, brief RELE-37 §5.6). Only the
 * fields a person approves count: the keys of `approvedContent` in
 * `src/desk/approval-hash.ts`, which a test ties to this list (that module
 * needs `node:crypto`, so the web cannot import it).
 */

import type { UnitView } from "../api/units.js";

export const APPROVED_FIELDS = [
  "id",
  "unit_commit",
  "red_test",
  "spec",
  "allowed_paths",
  "protected_paths",
  "acceptance",
  "level",
  "kind",
  "deps",
  "repo",
  "base_sha",
] as const;

/** `field` is `allowed_paths` or, inside an object, `acceptance.checks`. */
export interface Change {
  field: string;
  before: string;
  after: string;
}

const text = (value: unknown) => JSON.stringify(value, null, 1) ?? "";
const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

function changesOf(field: string, before: unknown, after: unknown): Change[] {
  if (isRecord(before) && isRecord(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
    return keys.flatMap((key) =>
      changesOf(`${field}.${key}`, before[key], after[key]),
    );
  }
  const was = text(before);
  const now = text(after);
  return was === now ? [] : [{ field, before: was, after: now }];
}

/** Every approved field whose value differs, in the order above. */
export function changedFields(before: UnitView, after: UnitView): Change[] {
  return APPROVED_FIELDS.flatMap((field) =>
    changesOf(field, before[field], after[field]),
  );
}

/** Whether `field` (or something inside it) changed. */
export function touched(changes: readonly Change[], field: string): boolean {
  return changes.some(
    (c) => c.field === field || c.field.startsWith(`${field}.`),
  );
}
