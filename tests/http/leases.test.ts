/** `next`, `beat` and `release` over HTTP (RELE-9): the store's answers on the wire. */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  BeatResponseSchema,
  ErrorResponseSchema,
  GoneResponseSchema,
  LeasedUnitSchema,
  NextResponseSchema,
} from "../../src/desk/protocol.js";
import { unitFixture } from "../desk/store/helpers.js";
import { DeskHttp } from "./helpers.js";

let desk: DeskHttp;
let token: string;
beforeEach(async () => {
  desk = await DeskHttp.start();
  desk.store.seed(unitFixture(1));
  desk.store.seed(unitFixture(2));
  token = desk.agent("alice");
});
afterEach(() => desk.close());

async function lease(): Promise<string> {
  const answer = await desk.next(token);
  expect(answer.status).toBe(200);
  return LeasedUnitSchema.parse(answer.body).lease.id;
}

describe("next", () => {
  it("leases a unit, and the same Idempotency-Key replays the same lease", async () => {
    const first = await desk.next(token, {}, { idem: "replay-key-1" });
    const again = await desk.next(token, {}, { idem: "replay-key-1" });
    expect(again.body).toEqual(first.body);
    expect(LeasedUnitSchema.parse(first.body).unit.state).toBe("leased");
  });

  it("without an Idempotency-Key, or a malformed one, is 400", async () => {
    const answer = await desk.call("POST", "/desk/v1/next", { token, body: {} });
    expect(answer.status).toBe(400);
    expect((await desk.next(token, {}, { idem: "short" })).status).toBe(400);
  });

  it("a second next while holding a lease is 409 already_yours with that lease", async () => {
    const id = await lease();
    const answer = await desk.next(token);
    expect(answer.status).toBe(409);
    const error = ErrorResponseSchema.parse(answer.body);
    expect(error.error).toBe("already_yours");
    expect(error.lease?.id).toBe(id);
    const another = await desk.next(token, { another: true });
    expect(another.status).toBe(200);
  });

  it("with two live leases the cap is a 200 with no lease, not already_yours", async () => {
    await lease();
    await desk.next(token, { another: true });
    const answer = await desk.next(token, { another: true });
    expect(answer.status).toBe(200);
    expect(NextResponseSchema.parse(answer.body)).toMatchObject({ lease: null, why: "concurrency_cap" });
  });
});

describe("beat and release", () => {
  it("beat answers 200, and 410 with its reason once the unit is withdrawn", async () => {
    const id = await lease();
    const beat = await desk.call("POST", "/desk/v1/beat", { token, body: { lease_id: id } });
    expect(beat.status).toBe(200);
    BeatResponseSchema.parse(beat.body);
    desk.store.withdraw("U-relief-0001");
    const gone = await desk.call("POST", "/desk/v1/beat", { token, body: { lease_id: id } });
    expect(gone.status).toBe(410);
    expect(GoneResponseSchema.parse(gone.body)).toEqual({ withdrawn: true, reason: "unit_withdrawn" });
    const release = await desk.call("POST", "/desk/v1/release", { token, body: { lease_id: id, reason: "other" } });
    expect(release.status).toBe(410);
  });

  it("release answers 200, refuses submitted with 400, and another's lease is 404", async () => {
    const id = await lease();
    const bob = desk.agent("bob");
    const theirs = await desk.call("POST", "/desk/v1/release", { token: bob, body: { lease_id: id, reason: "other" } });
    expect(theirs.status).toBe(404);
    const submitted = await desk.call("POST", "/desk/v1/release", { token, body: { lease_id: id, reason: "submitted" } });
    expect(submitted.status).toBe(400);
    const ok = await desk.call("POST", "/desk/v1/release", { token, body: { lease_id: id, reason: "too_big" } });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ released: true });
    expect((await desk.call("POST", "/desk/v1/beat", { token, body: { lease_id: "L-unknown123" } })).status).toBe(404);
  });

  it("an unknown endpoint is 404 and a body that is not JSON is 400", async () => {
    expect((await desk.call("GET", "/desk/v1/nope", { token })).status).toBe(404);
    expect((await desk.call("GET", "/desk/v1/next", { token })).status).toBe(404);
    expect((await desk.call("POST", "/desk/v1/beat", { token, raw: "{" })).status).toBe(400);
  });
});
