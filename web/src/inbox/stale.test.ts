import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import type { UnitView } from "../api/units.js";
import { changesSince } from "./stale.js";

const EXAMPLE = new URL(
  "../../../docs/contracts/examples/Unit.approved.json",
  import.meta.url,
);
const read = JSON.parse(readFileSync(EXAMPLE, "utf8")) as UnitView;
const budget = (n: number): UnitView => ({
  ...read,
  acceptance: { ...read.acceptance, diff_budget_lines: n },
});

describe("what changed since the version read before stale_hash", () => {
  it("is unknown while that same version is still on screen", () => {
    expect(changesSince(read, read)).toBeNull();
  });

  it("is named once another version of the unit is on screen", () => {
    const now = changesSince(read, budget(80));
    expect(now?.id).toBe(read.id);
    expect(now?.value.map((c) => c.field))
      .toEqual(["acceptance.diff_budget_lines"]);
  });

  it("is empty, not unknown, when only the hash changed", () => {
    const now = { ...read, approval_hash: "f".repeat(64) };
    expect(changesSince(read, now)).toEqual({ id: read.id, value: [] });
  });

  it("is unknown for another unit, or with nothing read", () => {
    expect(changesSince(read, { ...read, id: "U-other-0001" })).toBeNull();
    expect(changesSince(null, read)).toBeNull();
    expect(changesSince(read, null)).toBeNull();
  });
});
