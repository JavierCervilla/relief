/**
 * What the desk answers when its own side fails (RELE-9): a response that does not match its schema
 * is never sent, a busy store is 503 with Retry-After, and nothing internal leaks.
 */

import { afterEach, describe, expect, it } from "vitest";

import type { DeskStore } from "../../src/desk/store/desk-store.js";
import { DeskHttp } from "./helpers.js";

const SECRET_DETAIL = "SELECT secret FROM internals at /srv/desk.db";

/** A store whose `status` answers what the test says, or throws it. */
function fakeStore(status: () => unknown): DeskStore {
  const refuse = () => {
    throw new Error("not used");
  };
  return {
    seed: refuse,
    unit: refuse,
    pendingProposals: refuse,
    propose: refuse,
    publish: refuse,
    decide: refuse,
    decisions: refuse,
    units: refuse,
    inbox: refuse,
    unitSubmissions: refuse,
    disputes: refuse,
    decideRepro: refuse,
    next: refuse,
    beat: refuse,
    release: refuse,
    status: status as DeskStore["status"],
    submit: refuse,
    submission: refuse,
    recordJudgement: refuse,
    pendingVerdicts: refuse,
    recordVerdict: refuse,
    adversarialPending: refuse,
    adversarialTarget: refuse,
    deliverRepros: refuse,
    pendingAdversarial: refuse,
    recordAdversarial: refuse,
    pendingMerges: refuse,
    recordMerge: refuse,
    withdraw: refuse,
    requestFeature: refuse,
    featureRequests: refuse,
    featureRequest: refuse,
    decideFeatureRequest: refuse,
    close: () => undefined,
  };
}

let desk: DeskHttp | undefined;
afterEach(() => desk?.close());

async function statusWith(status: () => unknown) {
  desk = await DeskHttp.start(fakeStore(status));
  return desk.call("GET", "/desk/v1/status", { token: desk.agent("alice") });
}

describe("server-side failures", () => {
  it("a response that does not match its schema is a 500 with a generic error, never sent", async () => {
    const answer = await statusWith(() => ({ handle: "alice", leases: [], cooldowns: [], secret: SECRET_DETAIL }));
    expect(answer.status).toBe(500);
    expect(answer.body).toEqual({ error: "internal_error", message: "internal error" });
    expect(answer.text).not.toContain("secret");
  });

  it("an exception is a 500 that says nothing about its cause", async () => {
    const answer = await statusWith(() => {
      throw new Error(SECRET_DETAIL);
    });
    expect(answer.status).toBe(500);
    expect(answer.text).not.toContain("SELECT");
    expect(answer.body).toEqual({ error: "internal_error", message: "internal error" });
  });

  it("a store that cannot take the write lock is 503 unavailable with Retry-After", async () => {
    const answer = await statusWith(() => {
      throw Object.assign(new Error("database is locked"), { code: "ERR_SQLITE_ERROR", errcode: 5 });
    });
    expect(answer.status).toBe(503);
    expect(answer.body).toMatchObject({ error: "unavailable", retry_after_s: 2 });
    expect(answer.headers["retry-after"]).toBe("2");
  });
});
