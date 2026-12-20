/**
 * J6 adversary repro for U-relief-0013: a skipped check is excused only when it was skipped behind
 * the cancelled one. «Guardián · English gate» runs in its own workflow (`english-gate.yml`), with
 * no `needs` on «Gate · typecheck + lint + tests», so the gate's cancellation cannot skip it. The
 * change excuses every skipped check as soon as any check is cancelled, so a head that skips the
 * English gate and cancels the test gate is FAULT job_cancelled (free) instead of REJECTED ci_red.
 */

import { describe, expect, it } from "vitest";

import { checksStep } from "../../../src/desk/judge/checks-step.js";
import type { Unit } from "../../../src/desk/unit.js";
import { unitFixture } from "../store/helpers.js";
import { FakeJudgeChecks } from "./scenarios.js";

const HEAD = "a".repeat(40);
const GATE = "Gate · typecheck + lint + tests";
const ENGLISH = "Guardián · English gate";

function unitChecking(names: readonly string[]): Unit {
  const unit = unitFixture(1);
  return { ...unit, acceptance: { ...unit.acceptance, checks: [...names] } };
}

describe("U-relief-0013 adversary: a skipped check from another workflow", () => {
  it("is still red when an unrelated check was cancelled", async () => {
    const checks = new FakeJudgeChecks()
      .set(HEAD, GATE, "cancelled")
      .set(HEAD, ENGLISH, "skipped")
      .set("main", GATE, "success")
      .set("main", ENGLISH, "success");
    expect(await checksStep(unitChecking([GATE, ENGLISH]), HEAD, checks)).toMatchObject({ reason: "ci_red" });
  });
});
