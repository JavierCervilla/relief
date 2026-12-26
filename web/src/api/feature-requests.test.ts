import { describe, expect, it } from "vitest";

import {
  getNewestRequests,
  getOpenRequests,
  markFeatureRequest,
} from "./feature-requests.js";

interface Seen {
  url: string;
  init: RequestInit;
}

function fake(status: number, body?: unknown) {
  const seen: Seen[] = [];
  const fetchFn = (url: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(url), init: init ?? {} });
    const text = body === undefined ? null : JSON.stringify(body);
    return Promise.resolve(new Response(text, { status }));
  };
  return { fetchFn: fetchFn as typeof fetch, seen };
}

const OPEN = {
  id: "FR-relief-0001",
  handle: "alice",
  scope: "agent",
  title: "Read the log of a red CI check",
  problem: "I cannot read why it failed.",
  tried: null,
  unit_id: null,
  created_at: "2026-12-19T10:00:00.000Z",
  state: "open",
  decision: null,
};
const MARKED = {
  ...OPEN,
  state: "accepted",
  decision: { by: "carol", at: "2026-12-19T11:00:00.000Z", reason: "Yes." },
};

describe("the feature request routes", () => {
  it("lists the newest requests, and every open one", async () => {
    const { fetchFn, seen } = fake(200, { feature_requests: [OPEN] });
    const all = await getNewestRequests(fetchFn);
    expect(all).toEqual({
      ok: true, status: 200, data: { feature_requests: [OPEN] },
    });
    const open = await getOpenRequests(fetchFn);
    expect(open).toEqual({ ok: true, status: 200, data: [OPEN] });
    expect(seen.map((s) => s.url)).toEqual([
      "/desk/v1/feature-requests",
      "/desk/v1/feature-requests?state=open",
    ]);
    expect(seen[0]?.init.method).toBe("GET");
  });

  it("refuses a list that does not match the desk's schema", async () => {
    const odd = { feature_requests: [{ ...OPEN, decision: MARKED.decision }] };
    expect((await getNewestRequests(fake(200, odd).fetchFn)).ok)
      .toBe(false);
  });

  it("marks one with the state and the reason, as JSON with intent",
    async () => {
      const { fetchFn, seen } = fake(200, MARKED);
      const body = { state: "accepted", reason: "Yes." } as const;
      const result = await markFeatureRequest(fetchFn, OPEN.id, body);
      expect(result).toEqual({ ok: true, status: 200, data: MARKED });
      const s = seen[0] as Seen;
      expect(s.url).toBe("/desk/v1/feature-requests/FR-relief-0001/decision");
      expect(s.init.method).toBe("POST");
      expect(JSON.parse(String(s.init.body))).toEqual(body);
      const headers = s.init.headers as Record<string, string>;
      expect(headers["X-Relevo-Intent"]).toBe("1");
      expect(headers["Content-Type"]).toBe("application/json");
    });
});
