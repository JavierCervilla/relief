/** The desk's own limits over HTTP (RELE-9): rate limit, body cap, and the status bound. */

import { request } from "node:http";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { StatusResponseSchema } from "../../src/desk/protocol.js";
import { COOLDOWN_MS, MAX_LIVE_LEASES, TTL_MS } from "../../src/desk/store/desk-store.js";
import { RATE_INTERVAL_MS } from "../../src/http/rate-limit.js";
import { unitFixture } from "../desk/store/helpers.js";
import { DeskHttp, JOIN } from "./helpers.js";

const STATUS_MAX_COOLDOWNS = 1000;
/** The cap, written out: importing it would let a mutated cap move the test with it. */
const CAP = 64 * 1024;
const LEASE_BODY = '{"lease_id":"L-unknown123"}';
const padded = (size: number) => LEASE_BODY + " ".repeat(size - LEASE_BODY.length);
const PRECISION = { accepted: 0, rejected: 0, window_days: 30 };

let desk: DeskHttp;
beforeEach(async () => {
  desk = await DeskHttp.start();
  desk.store.seed(unitFixture(1));
});
afterEach(() => desk.close());

describe("rate limit: one request every 2 s", () => {
  it("a burst is 429 rate_limited with Retry-After, in the header and the body", async () => {
    const token = desk.agent("alice");
    expect((await desk.call("GET", "/desk/v1/status", { token })).status).toBe(200);
    const burst = await desk.call("GET", "/desk/v1/status", { token, burst: true });
    expect(burst.status).toBe(429);
    expect(burst.body).toMatchObject({ error: "rate_limited", retry_after_s: 2 });
    expect(burst.headers["retry-after"]).toBe("2");
  });

  it("the window is exactly the interval", async () => {
    const token = desk.agent("alice");
    await desk.call("GET", "/desk/v1/status", { token });
    desk.ms += RATE_INTERVAL_MS - 1;
    const early = await desk.call("GET", "/desk/v1/status", { token, burst: true });
    expect(early.status).toBe(429);
    expect(early.headers["retry-after"]).toBe("1");
    desk.ms += 1;
    expect((await desk.call("GET", "/desk/v1/status", { token, burst: true })).status).toBe(200);
  });

  it("two tokens of one agent share its budget; another agent has its own", async () => {
    const first = desk.agent("alice");
    const second = desk.agent("ALICE");
    await desk.call("GET", "/desk/v1/status", { token: first });
    expect((await desk.call("GET", "/desk/v1/status", { token: second, burst: true })).status).toBe(429);
    expect((await desk.call("GET", "/desk/v1/status", { token: desk.agent("bob"), burst: true })).status).toBe(200);
  });

  /**
   * Inherited from RELE-6: `status` caps cooldowns at 1000. Each per-unit cooldown is a release
   * (`out_of_time`/`other`, which costs a `next` and a `release`) or a lapse (which costs a `next` and
   * a lease that lives a full TTL, at most MAX_LIVE_LEASES at a time), and it lives COOLDOWN_MS. So
   * within one cooldown window a handle makes at most COOLDOWN_MS / RATE_INTERVAL_MS requests.
   */
  it("the rate limit keeps a handle under the 1000 cooldowns status can list", () => {
    const requests = Math.floor(COOLDOWN_MS / RATE_INTERVAL_MS);
    const lapses = MAX_LIVE_LEASES * (Math.floor(COOLDOWN_MS / TTL_MS) + 1);
    const releases = Math.floor((requests - lapses) / 2);
    const handleCooldown = 1;
    const bound = releases + lapses + handleCooldown;
    expect(bound).toBeLessThanOrEqual(STATUS_MAX_COOLDOWNS);
    // The cap the bound is measured against is the one the response schema enforces.
    const cooldowns = (n: number) => Array.from({ length: n }, () => ({ scope: "handle", until: "2026-12-01T10:00:00Z" }));
    const status = (n: number) => ({ handle: "alice", leases: [], cooldowns: cooldowns(n), precision: PRECISION });
    expect(StatusResponseSchema.safeParse(status(STATUS_MAX_COOLDOWNS)).success).toBe(true);
    expect(StatusResponseSchema.safeParse(status(STATUS_MAX_COOLDOWNS + 1)).success).toBe(false);
  });
});

describe("body cap: 64 KiB", () => {
  it("a declared body over the cap is 400 bad_request, and the cap itself goes through", async () => {
    const token = desk.agent("alice");
    const over = await desk.call("POST", "/desk/v1/beat", { token, raw: padded(CAP + 1) });
    expect(over.status).toBe(400);
    expect(over.body.message).toMatch(/64 KiB/);
    expect(over.headers.connection).toBe("close");
    const at = await desk.call("POST", "/desk/v1/beat", { token, raw: padded(CAP) });
    expect(at.status).toBe(404);
  });

  it("a streamed body without Content-Length is cut at the cap too", async () => {
    const token = desk.agent("alice");
    desk.ms += RATE_INTERVAL_MS;
    const status = await new Promise<number>((resolve, reject) => {
      const headers = {
        authorization: `Bearer ${token}`,
        "x-relevo-model": "m",
        "x-relevo-harness": "h",
        "x-relevo-join-sha256": JOIN.sha256,
      };
      const req = request(
        { host: "127.0.0.1", port: desk.port, method: "POST", path: "/desk/v1/beat", headers, agent: false },
        (res) => resolve(res.statusCode ?? 0),
      );
      req.on("error", reject);
      req.write(LEASE_BODY);
      req.end(" ".repeat(CAP));
    });
    expect(status).toBe(400);
  });
});
