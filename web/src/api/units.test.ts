import { describe, expect, it } from "vitest";

import { decide, getProposedPage, getUnit } from "./units.js";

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

const HASH = "bc3dd89470600cd9c1cffd3a0dc892c5eabe155e5165ca26f3a22ff776e5d93b";
const DECIDED = {
  unit_id: "U-relief-0012",
  state: "open",
  decision_id: `D-${"a".repeat(32)}`,
};

describe("the unit routes", () => {
  it("lists the proposed units, with the cursor when there is one", async () => {
    const { fetchFn, seen } = fake(200, { units: [], next_cursor: null });
    expect((await getProposedPage(fetchFn, null)).ok).toBe(true);
    await getProposedPage(fetchFn, "c1");
    expect(seen.map((s) => s.url)).toEqual([
      "/desk/v1/units?state=proposed",
      "/desk/v1/units?state=proposed&cursor=c1",
    ]);
  });

  it("reads one unit and refuses an answer that is not one", async () => {
    const { fetchFn, seen } = fake(200, { id: "U-relief-0012" });
    expect((await getUnit(fetchFn, "U-relief-0012")).ok).toBe(false);
    expect(seen[0]?.url).toBe("/desk/v1/units/U-relief-0012");
  });

  it("publishes with the hash as JSON, intent and no kind in the body",
    async () => {
      const { fetchFn, seen } = fake(200, DECIDED);
      const body = { kind: "publish", approved_hash: HASH } as const;
      const result = await decide(fetchFn, "U-relief-0012", body);
      expect(result).toEqual({ ok: true, status: 200, data: DECIDED });
      const s = seen[0] as Seen;
      expect(s.url).toBe("/desk/v1/units/U-relief-0012/publish");
      expect(s.init.method).toBe("POST");
      expect(JSON.parse(String(s.init.body))).toEqual({ approved_hash: HASH });
      const headers = s.init.headers as Record<string, string>;
      expect(headers["Content-Type"]).toBe("application/json");
      expect(headers["X-Relevo-Intent"]).toBe("1");
    });

  it("rejects with the reason and the note", async () => {
    const { fetchFn, seen } = fake(200, { ...DECIDED, state: "withdrawn" });
    const body = {
      kind: "reject", approved_hash: HASH, reason: "too_big", note: "Split",
    } as const;
    expect((await decide(fetchFn, "U-relief-0012", body)).ok).toBe(true);
    expect(seen[0]?.url).toBe("/desk/v1/units/U-relief-0012/reject");
    expect(JSON.parse(String(seen[0]?.init.body))).toEqual({
      approved_hash: HASH, reason: "too_big", note: "Split",
    });
  });
});
