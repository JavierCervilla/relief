/**
 * Red test of a Relevo desk unit. It was an open `it.fails` finding in `tests/e2e/journeys/adversarial/A3-j5-cancel-behind-battery-charged.test.ts`,
 * taken out of main so the desk could take it as a unit; it passes the day the fix lands, and then
 * stays as a gate.
 */

import { describe, expect, it } from "vitest";

import { loadDeskConfig } from "../../../../src/desk/config.js";
import { checksStep } from "../../../../src/desk/judge/checks-step.js";
import type { Unit } from "../../../../src/desk/unit.js";
import { unitFixture } from "../../../desk/store/helpers.js";
import { FakeJudgeChecks } from "../../../desk/judge/scenarios.js";

const HEAD = "a".repeat(40);
const GATE = "Gate · typecheck + lint + tests";
const BATTERY = "Gate · mutation battery (all shards)";

function unitChecking(names: readonly string[]): Unit {
  const unit = unitFixture(1);
  return { ...unit, acceptance: { ...unit.acceptance, checks: [...names] } };
}

describe("A3 · a cancelled job behind the battery aggregate", () => {

  it("H1: the gate cancelled on both attempts is FAULT job_cancelled, not REJECTED ci_red", async () => {
    const required = loadDeskConfig("desk.config.json").required_checks;
    expect(required).toContain(BATTERY);
    // The second attempt was cancelled too: retryRed answers `spent` (the FakeJudgeChecks default).
    const checks = new FakeJudgeChecks().set(HEAD, GATE, "cancelled").set(HEAD, BATTERY, "skipped");
    expect(await checksStep(unitChecking(required), HEAD, checks)).toMatchObject({ fault: "job_cancelled" });
  });

});
