/**
 * Feature requests in the store (RELE-71): numbered per repo, a queue of open requests per handle
 * counted in the same transaction, a unit id that must exist, and a person's mark that overwrites
 * the last one and never goes back to open.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { FeatureRequestSchema } from "../../../src/desk/feature-request-protocol.js";
import { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { Clock, unitFixture } from "./helpers.js";

const REPO = "javiercervilla/relief";
const BODY = { title: "A tool to read CI logs", problem: "I cannot see why J5 is red.\nOnly the check name." };

let clock: Clock;
let store: SqliteDeskStore;
beforeEach(() => {
  clock = new Clock();
  store = new SqliteDeskStore({ path: ":memory:", clock: clock.now });
});
afterEach(() => store.close());

const ask = (handle = "alice", body: Record<string, unknown> = BODY, max = 5, scope = "agent" as const) =>
  store.requestFeature({ repo: REPO, handle, scope, body: body as typeof BODY }, max);

function created(result: ReturnType<typeof ask>) {
  if ("error" in result) throw new Error(result.error);
  return FeatureRequestSchema.parse(result.request);
}

describe("requestFeature", () => {
  it("stores the request verbatim, open, numbered FR-<repo>-NNNN, signed by the handle and scope given", () => {
    store.seed(unitFixture(1));
    const first = created(ask("Alice", { ...BODY, tried: "grep", unit_id: "U-relief-0001" }));
    expect(first).toEqual({
      id: "FR-relief-0001",
      handle: "alice",
      scope: "agent",
      title: BODY.title,
      problem: BODY.problem,
      tried: "grep",
      unit_id: "U-relief-0001",
      created_at: "2026-12-01T10:00:00.000Z",
      state: "open",
      decision: null,
    });
  });

  it("is refused invalid_unit when unit_id names no unit, and stores nothing", () => {
    expect(ask("alice", { ...BODY, unit_id: "U-relief-0042" })).toEqual({ error: "invalid_unit" });
    expect(store.featureRequests({})).toEqual([]);
  });

  it("numbers on past the highest id", () => {
    created(ask());
    expect(created(ask("bob")).id).toBe("FR-relief-0002");
  });

  it("without unit_id or tried, both are null", () => {
    expect(created(ask())).toMatchObject({ tried: null, unit_id: null });
  });
});

describe("the queue of open requests is per handle", () => {
  it("is full at max open requests of that handle: queue_full, nothing stored", () => {
    created(ask("alice", BODY, 2));
    created(ask("alice", BODY, 2));
    expect(ask("alice", BODY, 2)).toEqual({ error: "queue_full" });
    expect(store.featureRequests({ handle: "alice" })).toHaveLength(2);
  });

  it("another handle's queue does not count", () => {
    created(ask("alice", BODY, 1));
    expect(created(ask("bob", BODY, 1)).handle).toBe("bob");
  });

  it("a marked request frees its place", () => {
    const first = created(ask("alice", BODY, 1));
    store.decideFeatureRequest(first.id, { by: "carol", state: "dismissed", reason: "no" });
    expect(created(ask("alice", BODY, 1)).id).toBe("FR-relief-0002");
  });

  it("refuses a max below 1", () => {
    expect(() => ask("alice", BODY, 0)).toThrow(RangeError);
  });
});

describe("featureRequests and featureRequest", () => {
  it("lists newest first, by handle and by state", () => {
    const a = created(ask("alice"));
    clock.advance(1);
    const b = created(ask("bob"));
    store.decideFeatureRequest(a.id, { by: "carol", state: "accepted", reason: "yes" });
    expect(store.featureRequests({}).map((r) => r.id)).toEqual([b.id, a.id]);
    expect(store.featureRequests({ handle: "Bob" }).map((r) => r.id)).toEqual([b.id]);
    expect(store.featureRequests({ state: "accepted" }).map((r) => r.id)).toEqual([a.id]);
    expect(store.featureRequests({ handle: "bob", state: "accepted" })).toEqual([]);
  });

  it("reads one by id, or null", () => {
    const a = created(ask());
    expect(store.featureRequest(a.id)).toEqual(a);
    expect(store.featureRequest("FR-relief-0099")).toBeNull();
  });
});

describe("decideFeatureRequest", () => {
  it("marks it with the person, the store's time and the reason", () => {
    const a = created(ask());
    clock.advance(5);
    const marked = store.decideFeatureRequest(a.id, { by: "Carol", state: "accepted", reason: "on the roadmap" });
    expect(marked).toEqual({
      ...a,
      state: "accepted",
      decision: { by: "carol", at: "2026-12-01T10:05:00.000Z", reason: "on the roadmap" },
    });
    expect(store.featureRequest(a.id)).toEqual(marked);
  });

  it("marking again overwrites the mark", () => {
    const a = created(ask());
    store.decideFeatureRequest(a.id, { by: "carol", state: "accepted", reason: "yes" });
    const again = store.decideFeatureRequest(a.id, { by: "dave", state: "dismissed", reason: "changed my mind" });
    expect(again).toMatchObject({ state: "dismissed", decision: { by: "dave", reason: "changed my mind" } });
  });

  it("an unknown id is null", () => {
    expect(store.decideFeatureRequest("FR-relief-0099", { by: "carol", state: "accepted", reason: "yes" })).toBeNull();
  });

  it("never goes back to open", () => {
    const a = created(ask());
    const open = { by: "carol", state: "open", reason: "reopen" } as unknown as { by: string; state: "accepted"; reason: string };
    expect(() => store.decideFeatureRequest(a.id, open)).toThrow();
    expect(store.featureRequest(a.id)?.state).toBe("open");
  });
});

describe("unit ids", () => {
  it("names a unit that exists", () => {
    store.seed(unitFixture(1));
    expect(created(ask("alice", { ...BODY, unit_id: "U-relief-0001" })).unit_id).toBe("U-relief-0001");
  });
});
