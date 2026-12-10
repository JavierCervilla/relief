import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

// Test only: this module needs node:crypto, which the web never loads.
import { approvedContent } from "../../../src/desk/approval-hash.js";
import type { UnitView } from "../api/units.js";
import { APPROVED_FIELDS, changedFields, touched } from "./changed.js";

const EXAMPLE = new URL(
  "../../../docs/contracts/examples/Unit.approved.json",
  import.meta.url,
);
const unit = JSON.parse(readFileSync(EXAMPLE, "utf8")) as UnitView;

describe("the changed fields", () => {
  it("are the fields of approvedContent, all of them and only them", () => {
    const keys = Object.keys(approvedContent(unit));
    expect([...APPROVED_FIELDS].sort()).toEqual(keys.sort());
  });

  it("none when only what is not approved changed", () => {
    const after = { ...unit, state: "withdrawn", approval_hash: "f".repeat(64) };
    expect(changedFields(unit, after as UnitView)).toEqual([]);
  });

  it("names the inner field, with before and after", () => {
    const after = structuredClone(unit);
    after.acceptance.diff_budget_lines = 80;
    after.allowed_paths = ["src/desk/store/**", "src/desk/store/lease-ops.ts"];
    const changes = changedFields(unit, after);
    expect(changes.map((c) => c.field)).toEqual([
      "allowed_paths",
      "acceptance.diff_budget_lines",
    ]);
    expect(changes[1]).toMatchObject({ before: "120", after: "80" });
    expect(changes[0]?.after).toContain("lease-ops.ts");
  });

  it("tells which part of the unit a change touched", () => {
    const after = structuredClone(unit);
    after.spec.out_of_scope = [];
    const changes = changedFields(unit, after);
    expect(touched(changes, "spec")).toBe(true);
    expect(touched(changes, "spec.out_of_scope")).toBe(true);
    expect(touched(changes, "spec.details")).toBe(false);
    expect(touched(changes, "acceptance")).toBe(false);
  });
});
