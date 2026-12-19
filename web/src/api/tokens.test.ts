import { describe, expect, it } from "vitest";

import { getTokens, mintToken, revokeToken } from "./tokens.js";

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

const LISTING = {
  hash_prefix: "3f8a91d4",
  scope: "agent",
  handle: "relief-worker-1",
  created_at: "2026-12-19T13:30:00.000Z",
};
const TOKEN = `rlv_${"a".repeat(43)}`;

describe("the token routes", () => {
  it("lists the tokens, and refuses a list off the desk's schema",
    async () => {
      const { fetchFn, seen } = fake(200, { tokens: [LISTING] });
      expect(await getTokens(fetchFn)).toEqual({
        ok: true, status: 200, data: { tokens: [LISTING] },
      });
      expect(seen[0]?.url).toBe("/desk/v1/tokens");
      const odd = { tokens: [{ ...LISTING, token: TOKEN }] };
      expect((await getTokens(fake(200, odd).fetchFn)).ok).toBe(false);
    });

  it("mints with the scope and handle, as JSON with intent", async () => {
    const minted = { token: TOKEN, listing: LISTING };
    const { fetchFn, seen } = fake(201, minted);
    const body = { scope: "agent", handle: "relief-worker-1" } as const;
    const result = await mintToken(fetchFn, body);
    expect(result).toEqual({ ok: true, status: 201, data: minted });
    const s = seen[0] as Seen;
    expect(s.init.method).toBe("POST");
    expect(JSON.parse(String(s.init.body))).toEqual(body);
    const headers = s.init.headers as Record<string, string>;
    expect(headers["X-Relevo-Intent"]).toBe("1");
  });

  it("revokes by the prefix, and reports the desk's refusal", async () => {
    const { fetchFn, seen } = fake(204);
    expect((await revokeToken(fetchFn, "3f8a91d4")).ok).toBe(true);
    expect(seen[0]?.url).toBe("/desk/v1/tokens/3f8a91d4");
    expect(seen[0]?.init.method).toBe("DELETE");
    const gone = { error: "not_found", message: "no token" };
    const refused = await revokeToken(fake(404, gone).fetchFn, "00000000");
    expect(refused).toEqual({ ok: false, status: 404, error: gone });
  });
});
