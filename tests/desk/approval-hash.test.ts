import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { approvalHash, canonicalJson } from "../../src/desk/approval-hash.js";
import type { Unit } from "../../src/desk/unit.js";
import { redOf } from "./store/helpers.js";

const unit = (): Unit => JSON.parse(readFileSync("docs/contracts/examples/Unit.approved.json", "utf8")) as Unit;
const OTHER_SHA = "0000000000000000000000000000000000000001";

/** One edit per hashed field; the nested ones edit a single leaf. */
const hashed: Array<[string, (u: Unit) => void]> = [
  ["id", (u) => (u.id = "U-relief-0008")],
  ["red_test.failure_excerpt", (u) => (redOf(u).failure_excerpt = "Another failure the human reads.")],
  ["unit_commit", (u) => (u.unit_commit = OTHER_SHA)],
  ["red_test.path", (u) => (redOf(u).path = "tests/other.test.ts")],
  ["red_test.test_id", (u) => (redOf(u).test_id = "another case")],
  ["red_test.cmd", (u) => (redOf(u).cmd = "vitest-all")],
  ["red_test.failure_hash", (u) => (redOf(u).failure_hash = "f".repeat(64))],
  ["spec.summary", (u) => (u.spec.summary = "Something else.")],
  ["spec.details", (u) => (u.spec.details = "Other details.")],
  ["spec.out_of_scope", (u) => u.spec.out_of_scope.push("more")],
  ["allowed_paths", (u) => u.allowed_paths.push("src/**")],
  ["allowed_paths order", (u) => u.allowed_paths.unshift("src/**")],
  ["protected_paths", (u) => u.protected_paths.pop()],
  ["acceptance.checks", (u) => u.acceptance.checks.push("extra")],
  ["acceptance.diff_budget_lines", (u) => (u.acceptance.diff_budget_lines += 1)],
  ["level", (u) => (u.level = "hard")],
  ["kind", (u) => (u.kind = "feature")],
  ["deps", (u) => u.deps.push("U-relief-0001")],
  ["repo", (u) => (u.repo = "javiercervilla/other")],
  ["base_sha", (u) => (u.base_sha = OTHER_SHA)],
];

/** Fields outside the approval: the unit moves and is worked on without losing it. */
const unhashed: Array<[string, (u: Unit) => void]> = [
  ["state", (u) => (u.state = "leased")],
  ["approval", (u) => (u.approval = null)],
  ["failed_attempts", (u) => (u.failed_attempts = [])],
];

describe("I2 — the approval hash", () => {
  it.each(hashed)("changes when %s changes", (_field, edit) => {
    const changed = unit();
    edit(changed);
    expect(approvalHash(changed)).not.toBe(approvalHash(unit()));
  });

  it.each(unhashed)("does not change when %s changes", (_field, edit) => {
    const changed = unit();
    edit(changed);
    expect(approvalHash(changed)).toBe(approvalHash(unit()));
  });

  it("is a sha256 hex digest that does not depend on key order", () => {
    const original = unit();
    const reordered = Object.fromEntries(Object.entries(original).reverse()) as Unit;
    reordered.red_test = Object.fromEntries(Object.entries(redOf(original)).reverse()) as Unit["red_test"];
    expect(approvalHash(reordered)).toBe(approvalHash(original));
    expect(approvalHash(original)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("canonical JSON sorts keys at every depth and keeps array order", () => {
    expect(canonicalJson({ b: [2, 1], a: { d: null, c: "x" } })).toBe('{"a":{"c":"x","d":null},"b":[2,1]}');
    expect(() => canonicalJson({ a: undefined })).toThrow(TypeError);
  });
});
