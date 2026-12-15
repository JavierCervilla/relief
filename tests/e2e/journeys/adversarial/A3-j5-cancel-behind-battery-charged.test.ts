/**
 * Adversarial pass on RELE-61 (qa-adversario): the battery as one aggregate check and J5's rerun.
 *
 * Promise (README, J5): `FAULT job_cancelled` costs the agent nothing; a red is `REJECTED ci_red`
 * only after its run was retried once. RELE-61 put the 60 shards behind «Gate · mutation battery
 * (all shards)», which `needs: [gate, mutations]`: a cancelled gate or shard leaves the aggregate
 * `skipped` (README), J5 reads `skipped` as red, and a red decides before a cancelled run.
 *
 * H1: the gate's run is cancelled on both attempts (GitHub cancels a job that hits its
 * `timeout-minutes`; the gate has 15, the shards 15 with a slowest shard at 13.1 min). The verdict
 * should be `FAULT job_cancelled`, as it was while the shards were required one by one. It is
 * `REJECTED ci_red`: the cancellation is charged to the agent through the aggregate.
 *
 * `it.fails` is the open finding left for fix forward: its body asserts the wanted behaviour and
 * turns red once fixed, to be flipped to `it`.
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
const SHARD = (k: number): string => `Gate · la batería sabe ponerse roja (${String(k)}/60)`;

function unitChecking(names: readonly string[]): Unit {
  const unit = unitFixture(1);
  return { ...unit, acceptance: { ...unit.acceptance, checks: [...names] } };
}

describe("A3 · a cancelled job behind the battery aggregate", () => {
  it("control: the 62 checks required one by one before RELE-61 give FAULT job_cancelled", async () => {
    const before = [GATE, "Guardián · escalera de seguridad (secretos + SAST + deps)", ...Array.from({ length: 60 }, (_, i) => SHARD(i + 1))];
    const checks = new FakeJudgeChecks().set(HEAD, GATE, "cancelled");
    expect(await checksStep(unitChecking(before), HEAD, checks)).toMatchObject({ fault: "job_cancelled" });
  });

  it.fails("H1: the gate cancelled on both attempts is FAULT job_cancelled, not REJECTED ci_red", async () => {
    const required = loadDeskConfig("desk.config.json").required_checks;
    expect(required).toContain(BATTERY);
    // The second attempt was cancelled too: retryRed answers `spent` (the FakeJudgeChecks default).
    const checks = new FakeJudgeChecks().set(HEAD, GATE, "cancelled").set(HEAD, BATTERY, "skipped");
    expect(await checksStep(unitChecking(required), HEAD, checks)).toMatchObject({ fault: "job_cancelled" });
  });

});
