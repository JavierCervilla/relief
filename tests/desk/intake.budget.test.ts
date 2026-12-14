/**
 * Intake's time budget (RELE-22): `propose_unit` stops waiting at 30 s, so a proposal is stored
 * within the budget or not at all. A run that ends after the budget stores nothing, a run still
 * alive when it fires gets the abort and is not awaited, and no run starts after it.
 */

import { setTimeout as sleep } from "node:timers/promises";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { INTAKE_BUDGET_MS, IntakeTimeout, within } from "../../src/desk/budget.js";
import { intake } from "../../src/desk/intake.js";
import { REQUEST_TIMEOUT_MS } from "../../src/mcp/desk-client.js";
import { proposal, world, type World } from "./intake-fakes.js";

let w: World;
beforeEach(() => {
  w = world();
});
afterEach(() => w.store.close());

const stored = (): number => w.store.units({}).units.length;

/** A run that only ends when its request is aborted. */
const untilAborted = (request: { signal?: AbortSignal }): Promise<void> =>
  new Promise((resolve) => request.signal?.addEventListener("abort", () => resolve(), { once: true }));

describe("intake's time budget", () => {
  it("is under the 30 s propose_unit waits, so the proposer reads the answer", () => {
    expect(INTAKE_BUDGET_MS).toBeLessThan(REQUEST_TIMEOUT_MS);
  });

  it("runs that end after the budget store nothing, and no run starts past it", async () => {
    // The budget fires while the second run is held, then that run ends: no wall-clock race.
    const budget = new AbortController();
    let release = (): void => undefined;
    w.runner.hold = () => {
      if (w.runner.requests.length < 2) return Promise.resolve();
      budget.abort();
      return new Promise((resolve) => {
        release = resolve;
      });
    };
    await expect(intake(proposal(), w, budget.signal)).rejects.toBeInstanceOf(IntakeTimeout);
    release();
    await sleep(20);
    expect(w.runner.answered).toBe(2);
    expect(w.runner.requests).toHaveLength(2);
    expect(stored()).toBe(0);
  });

  it("a run still alive when the budget fires gets the abort and is not awaited", async () => {
    let release = (): void => undefined;
    w.runner.hold = (request) => {
      void untilAborted(request);
      return new Promise((resolve) => {
        release = resolve;
      });
    };
    await expect(intake(proposal(), w, AbortSignal.timeout(30))).rejects.toBeInstanceOf(IntakeTimeout);
    expect(w.runner.requests).toHaveLength(1);
    expect(w.runner.requests[0]?.signal?.aborted).toBe(true);
    release();
    await sleep(20);
    expect(w.runner.requests).toHaveLength(1);
    expect(stored()).toBe(0);
  });

  it("the cheap checks count too: a forge that does not answer runs nothing", async () => {
    w.checks.conclusions = () => new Promise(() => undefined);
    await expect(intake(proposal(), w, AbortSignal.timeout(30))).rejects.toBeInstanceOf(IntakeTimeout);
    expect(w.runner.requests).toHaveLength(0);
    expect(stored()).toBe(0);
  });

  it("a deadline passed by the time the store commits stores nothing: IntakeTimeout, never a late unit", async () => {
    const signal = new AbortController().signal;
    await expect(intake(proposal(), w, signal, Date.now() - 1)).rejects.toBeInstanceOf(IntakeTimeout);
    expect(w.runner.requests).toHaveLength(3);
    expect(stored()).toBe(0);
  });

  it("within the budget the proposal is stored, and each run carried the signal", async () => {
    const signal = AbortSignal.timeout(5_000);
    const result = await intake(proposal(), w, signal);
    expect(result.accepted).toBe(true);
    expect(w.runner.requests.map((r) => r.signal)).toEqual([signal, signal, signal]);
    expect(stored()).toBe(1);
  });
});

describe("within", () => {
  it("passes the work's answer or its error through while the signal has not fired", async () => {
    const signal = new AbortController().signal;
    expect(await within(Promise.resolve(7), signal)).toBe(7);
    await expect(within(Promise.reject(new Error("boom")), signal)).rejects.toThrow("boom");
  });

  it("a late rejection after the budget fired is dropped, never unhandled", async () => {
    const controller = new AbortController();
    const late = sleep(10).then(() => {
      throw new Error("late");
    });
    const waiting = within(late, controller.signal);
    controller.abort();
    await expect(waiting).rejects.toBeInstanceOf(IntakeTimeout);
    await sleep(20);
  });
});
