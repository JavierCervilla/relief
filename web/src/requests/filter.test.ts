import { describe, expect, it } from "vitest";

import type { FeatureRequest } from "../api/feature-requests.js";
import { afterMark, countsOf, inState, withMark, withOpen } from "./filter.js";

function request(n: number, state: FeatureRequest["state"]): FeatureRequest {
  const decision = state === "open"
    ? null
    : { by: "carol", at: "2026-12-19T11:00:00.000Z", reason: "Why." };
  return {
    id: `FR-relief-000${n}`, handle: "alice", scope: "agent",
    title: `Title ${n}`, problem: "What it lacks.", tried: null,
    unit_id: null, created_at: "2026-12-19T10:00:00.000Z", state, decision,
  };
}

const LIST = [
  request(1, "open"), request(2, "accepted"), request(3, "open"),
  request(4, "dismissed"), request(5, "dismissed"),
];

describe("the requests' filter", () => {
  it("counts each state", () => {
    expect(countsOf(LIST)).toEqual({ open: 2, accepted: 1, dismissed: 2 });
    expect(countsOf([])).toEqual({ open: 0, accepted: 0, dismissed: 0 });
  });

  it("keeps the requests of one state, in the desk's order", () => {
    expect(inState(LIST, "open").map((r) => r.id))
      .toEqual(["FR-relief-0001", "FR-relief-0003"]);
    expect(inState(LIST, "accepted").map((r) => r.id))
      .toEqual(["FR-relief-0002"]);
  });

  it("goes on to the next open request after a mark", () => {
    const open = inState(LIST, "open");
    expect(afterMark(open, request(1, "accepted"), "open"))
      .toBe("FR-relief-0003");
    expect(afterMark([request(1, "open")], request(1, "dismissed"), "open"))
      .toBeNull();
  });

  it("stays on a request whose mark changed", () => {
    const marked = inState(LIST, "accepted");
    expect(afterMark(marked, request(2, "dismissed"), "accepted"))
      .toBe("FR-relief-0002");
  });

  it("a mark takes the request out of the open ones", () => {
    const marked = { ...request(1, "accepted") };
    const after = withMark(LIST, marked);
    expect(after).toHaveLength(LIST.length);
    expect(countsOf(after)).toEqual({ open: 1, accepted: 2, dismissed: 2 });
    expect(inState(after, "open").map((r) => r.id))
      .toEqual(["FR-relief-0003"]);
  });

  it("keeps an open request the capped newest-first read left out", () => {
    const capped = [request(2, "accepted"), request(4, "dismissed")];
    const open = [request(1, "open"), request(3, "open")];
    const list = withOpen(capped, open);
    expect(inState(list, "open").map((r) => r.id))
      .toEqual(["FR-relief-0001", "FR-relief-0003"]);
    expect(countsOf(list)).toEqual({ open: 2, accepted: 1, dismissed: 1 });
  });

  it("lists a request marked between the two reads once, as marked", () => {
    const list = withOpen([request(3, "accepted")], [request(3, "open")]);
    expect(list).toEqual([request(3, "accepted")]);
  });
});
