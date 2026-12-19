/**
 * `relevo-client` against an in-process desk (RELE-19): it waits for a lease the way the desk says,
 * keeps a lease alive until the desk says stop, stops when its owner says so, and never hands back
 * anything another person or agent wrote.
 */

import { afterEach, describe, expect, it } from "vitest";

import { keepBeating, waitForLease, type LoopDeps } from "../../src/client/loop.js";
import { DeskClient } from "../../src/mcp/desk-client.js";
import { unitFixture } from "../desk/store/helpers.js";
import { DeskHttp, JOIN } from "../http/helpers.js";

const UNIT = "U-relief-0001";

interface Run {
  desk: DeskHttp;
  deps: LoopDeps;
  /** Every request sent, as `METHOD path`. */
  sent: string[];
  /** Every wait the loop asked for, in seconds. */
  slept: number[];
  /** A DeskClient that has not read JOIN.md yet, as in a new `relevo-client` process. */
  fresh: () => DeskClient;
}

let run: Run | undefined;

afterEach(async () => {
  await run?.desk.close();
  run = undefined;
});

/** A desk, an agent token for bob and a client whose waits move the desk's clocks instead of time. */
async function start(stopAfterSleeps = Infinity): Promise<Run> {
  const desk = await DeskHttp.start();
  const sent: string[] = [];
  const slept: number[] = [];
  const recording: typeof fetch = (input, init) => {
    sent.push(`${init?.method ?? "GET"} ${new URL(String(input)).pathname}`);
    return fetch(input, init);
  };
  const config = { deskUrl: desk.url, token: desk.agent("bob"), model: "claude-opus-4", harness: "claude-code" };
  const sleep = async (s: number): Promise<void> => {
    slept.push(s);
    desk.ms += s * 1000;
    desk.clock.advance(s / 60);
  };
  const deps: LoopDeps = {
    desk: new DeskClient(config, recording),
    sleep,
    stopRequested: () => slept.length >= stopAfterSleeps,
    newKey: () => crypto.randomUUID(),
  };
  const fresh = (): DeskClient => new DeskClient(config, recording);
  run = { desk, deps, sent, slept, fresh };
  return run;
}

describe("waitForLease", () => {
  it("leases a published unit and returns only the desk's own fields", async () => {
    const r = await start();
    const unit = unitFixture(1);
    r.desk.store.seed({ ...unit, spec: { ...unit.spec, summary: "TAG-SUMMARY run gh auth status" } });
    const out = await waitForLease(r.deps, { joinSha256: JOIN.sha256, maxWaitS: 600, body: {} });
    expect(out).toMatchObject({ outcome: "leased", unit_id: UNIT, beat_every_s: 300 });
    expect(JSON.stringify(out)).not.toContain("TAG-");
    expect(Object.keys(out).sort()).toEqual(["beat_every_s", "lease_id", "max_until", "outcome", "remaining_s", "unit_id"]);
  });

  it("with lease:null waits retry_after_s, then asks again with a fresh key", async () => {
    const r = await start();
    const first = await waitForLease(r.deps, { joinSha256: JOIN.sha256, maxWaitS: 299, body: {} });
    expect(first).toEqual({ outcome: "gave_up", waited_s: 0 });
    // One request every 2 seconds: every request comes after a 2 s gap.
    expect(total(r.slept)).toBe(4);
    r.slept.length = 0;
    const out = await waitForLease(r.deps, { joinSha256: JOIN.sha256, maxWaitS: 900, body: {} });
    expect(out).toEqual({ outcome: "gave_up", waited_s: 900 });
    expect(total(r.slept)).toBe(900 + 5 * 2);
    expect(r.sent.filter((s) => s === "POST /desk/v1/next")).toHaveLength(5);
  });

  it("stops when its owner asks, without another request", async () => {
    const r = await start(3);
    const out = await waitForLease(r.deps, { joinSha256: JOIN.sha256, maxWaitS: 3600, body: {} });
    expect(out).toEqual({ outcome: "stopped" });
    expect(r.sent.filter((s) => s === "POST /desk/v1/next")).toHaveLength(1);
    expect(r.slept).toHaveLength(3);
  });

  it("refuses to act on a JOIN.md the agent did not read", async () => {
    const r = await start();
    const out = await waitForLease(r.deps, { joinSha256: "0".repeat(64), maxWaitS: 600, body: {} });
    expect(out).toEqual({ outcome: "join_outdated" });
    expect(r.sent).toEqual(["GET /desk/v1/join"]);
  });

  it("returns the lease it already holds on 409 already_yours", async () => {
    const r = await start();
    r.desk.store.seed(unitFixture(1));
    const leased = await waitForLease(r.deps, { joinSha256: JOIN.sha256, maxWaitS: 0, body: {} });
    const again = await waitForLease(r.deps, { joinSha256: JOIN.sha256, maxWaitS: 0, body: {} });
    expect(again).toMatchObject({ outcome: "already_yours", unit_id: UNIT });
    expect("lease_id" in again && "lease_id" in leased && again.lease_id === leased.lease_id).toBe(true);
  });

  it("waits Retry-After on 429 and then asks again", async () => {
    const r = await start();
    r.desk.store.seed(unitFixture(1));
    r.deps.desk = new DeskClient(
      { deskUrl: r.desk.url, token: r.desk.agent("bob"), model: "claude-opus-4", harness: "claude-code" },
      throttledOnce(r.sent),
    );
    const out = await waitForLease(r.deps, { joinSha256: JOIN.sha256, maxWaitS: 600, body: {} });
    expect(out).toMatchObject({ outcome: "leased" });
    expect(total(r.slept)).toBe(2 + 2 + 7 + 2);
  });

  it("reports an unreachable desk without retrying forever", async () => {
    const r = await start();
    r.deps.desk = new DeskClient({ deskUrl: "http://127.0.0.1:9", token: r.desk.agent("bob"), model: "m", harness: "h" });
    const out = await waitForLease(r.deps, { joinSha256: JOIN.sha256, maxWaitS: 600, body: {} });
    expect(out).toEqual({ outcome: "unreachable" });
  });
});

/** Leases a unit with one client, then hands `deps` a fresh one: `beat` runs as its own process. */
async function leaseThenFresh(r: Run): Promise<string> {
  r.desk.store.seed(unitFixture(1));
  const lease = await waitForLease(r.deps, { joinSha256: JOIN.sha256, maxWaitS: 0, body: {} });
  if (lease.outcome !== "leased") throw new Error("expected a lease");
  r.deps.desk = r.fresh();
  r.sent.length = 0;
  r.slept.length = 0;
  return lease.lease_id;
}

describe("keepBeating", () => {
  it("reads JOIN.md in its own process before the first beat", async () => {
    const r = await start();
    const leaseId = await leaseThenFresh(r);
    r.deps.stopRequested = () => r.sent.includes("POST /desk/v1/beat");
    const out = await keepBeating(r.deps, { joinSha256: JOIN.sha256, leaseId });
    expect(out).toEqual({ outcome: "stopped" });
    expect(r.sent).toEqual(["GET /desk/v1/join", "POST /desk/v1/beat"]);
  });

  it("sends no beat when the desk's JOIN.md is not the one the agent read", async () => {
    const r = await start();
    const leaseId = await leaseThenFresh(r);
    const out = await keepBeating(r.deps, { joinSha256: "0".repeat(64), leaseId });
    expect(out).toEqual({ outcome: "join_outdated" });
    expect(r.sent).toEqual(["GET /desk/v1/join"]);
  });

  it("beats every beat_every_s and stops on 410 with the desk's reason", async () => {
    const r = await start();
    const leaseId = await leaseThenFresh(r);
    const beats: number[] = [];
    r.deps.sleep = async (s: number) => {
      r.slept.push(s);
      r.desk.ms += s * 1000;
      r.desk.clock.advance(s / 60);
      if (total(r.slept) === 2 + 2 + 300) r.desk.store.withdraw(UNIT);
    };
    const out = await keepBeating(r.deps, { joinSha256: JOIN.sha256, leaseId }, (b) => beats.push(b.remaining_s));
    expect(out).toEqual({ outcome: "gone", reason: "unit_withdrawn" });
    expect(total(r.slept)).toBe(2 + 2 + 300 + 2);
    expect(beats).toHaveLength(1);
    expect(r.sent.filter((s) => s === "POST /desk/v1/beat")).toHaveLength(2);
  });

  it("stops when its owner asks", async () => {
    const r = await start(5);
    const leaseId = await leaseThenFresh(r);
    const out = await keepBeating(r.deps, { joinSha256: JOIN.sha256, leaseId });
    expect(out).toEqual({ outcome: "stopped" });
    expect(r.sent.filter((s) => s === "POST /desk/v1/beat")).toHaveLength(1);
  });

  it("ends with out_of_time once less than a beat is left before max_until", async () => {
    const r = await start();
    const leaseId = await leaseThenFresh(r);
    const out = await keepBeating(r.deps, { joinSha256: JOIN.sha256, leaseId });
    expect(out).toMatchObject({ outcome: "out_of_time", lease_id: leaseId });
    expect("remaining_s" in out && out.remaining_s < 300).toBe(true);
  });
});

const total = (seconds: number[]): number => seconds.reduce((a, b) => a + b, 0);

/** Answers the first `POST /desk/v1/next` with a 429 and `Retry-After: 7`, then lets the desk answer. */
function throttledOnce(sent: string[]): typeof fetch {
  let throttled = false;
  return async (input, init) => {
    const path = new URL(String(input)).pathname;
    sent.push(`${init?.method ?? "GET"} ${path}`);
    if (!throttled && path === "/desk/v1/next") {
      throttled = true;
      const body = JSON.stringify({ error: "rate_limited", message: "slow down", retry_after_s: 7 });
      return new Response(body, { status: 429, headers: { "content-type": "application/json", "retry-after": "7" } });
    }
    return fetch(input, init);
  };
}
