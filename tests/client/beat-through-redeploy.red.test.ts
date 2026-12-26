/**
 * Red test of a Relevo desk unit: a merge redeploys the desk, and for about a minute the proxy in
 * front of it answers 502 or 404 with a page of its own. `relevo-client beat` ended there, so the
 * lease the agent was working on lapsed behind its back.
 */

import { afterEach, describe, expect, it } from "vitest";

import { keepBeating, waitForLease, type LoopDeps } from "../../src/client/loop.js";
import { DeskClient } from "../../src/mcp/desk-client.js";
import { unitFixture } from "../desk/store/helpers.js";
import { DeskHttp, JOIN } from "../http/helpers.js";

const BEAT = "/desk/v1/beat";

let desk: DeskHttp | undefined;

afterEach(async () => {
  await desk?.close();
  desk = undefined;
});

/** What a proxy says while the desk behind it restarts: its own page, not the desk's contract. */
const proxy = (status: number): Response =>
  new Response("<html>down</html>", { status, headers: { "content-type": "text/html" } });

/** A leased unit, and a loop whose beats get `instead(n)` for the n-th one, or the desk's answer. */
async function leased(instead: (n: number) => Response | undefined) {
  const http = await DeskHttp.start();
  desk = http;
  let beats = 0;
  const through: typeof fetch = async (input, init) => {
    if (new URL(String(input)).pathname !== BEAT) return fetch(input, init);
    beats += 1;
    return instead(beats) ?? fetch(input, init);
  };
  const config = { deskUrl: http.url, token: http.agent("bob"), model: "m", harness: "h" };
  const sleep = async (s: number): Promise<void> => {
    http.ms += s * 1000;
    http.clock.advance(s / 60);
  };
  const deps: LoopDeps = {
    desk: new DeskClient(config, through),
    sleep,
    stopRequested: () => false,
    newKey: () => crypto.randomUUID(),
  };
  http.store.seed(unitFixture(1));
  const lease = await waitForLease(deps, { joinSha256: JOIN.sha256, maxWaitS: 0, body: {} });
  if (lease.outcome !== "leased") throw new Error("expected a lease");
  return { deps, leaseId: lease.lease_id, sent: () => beats };
}

describe("beat · the desk restarts behind its proxy", () => {
  it("keeps the lease alive through a 502 and a 404 that are not the desk's", async () => {
    const down: Record<number, number> = { 2: 502, 3: 502, 4: 404 };
    const { deps, leaseId } = await leased((n) => (down[n] === undefined ? undefined : proxy(down[n])));
    let kept = 0;
    deps.stopRequested = () => kept === 3;
    const out = await keepBeating(deps, { joinSha256: JOIN.sha256, leaseId }, () => (kept += 1));
    expect({ out, kept }).toEqual({ out: { outcome: "stopped" }, kept: 3 });
  });

  it("ends once the lease would have lapsed anyway", async () => {
    const { deps, leaseId, sent } = await leased((n) => (n === 1 ? undefined : proxy(502)));
    const out = await keepBeating(deps, { joinSha256: JOIN.sha256, leaseId });
    expect(out).toEqual({ outcome: "invalid_answer", status: 502 });
    expect(sent()).toBeLessThan(40);
  });

  it("still ends at once when the desk itself does not know the lease", async () => {
    const { deps, sent } = await leased(() => undefined);
    const out = await keepBeating(deps, { joinSha256: JOIN.sha256, leaseId: `L-${"0".repeat(32)}` });
    expect(out).toMatchObject({ outcome: "refused", status: 404 });
    expect(sent()).toBe(1);
  });
});
