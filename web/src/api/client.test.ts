import { describe, expect, it } from "vitest";

import {
  endSession,
  getInbox,
  getLoginClient,
  getSession,
  openSession,
} from "./client.js";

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

const header = (s: Seen, name: string) =>
  (s.init.headers as Record<string, string>)[name];
const SESSION = { handle: "alice", expires_at: "2026-12-08T15:00:00.000Z" };

describe("the desk client", () => {
  it("reads the session with the cookie and no intent header", async () => {
    const { fetchFn, seen } = fake(200, SESSION);
    expect(await getSession(fetchFn)).toEqual({
      ok: true,
      status: 200,
      data: SESSION,
    });
    expect(seen[0]?.url).toBe("/desk/v1/session");
    expect(seen[0]?.init.credentials).toBe("same-origin");
    expect(header(seen[0] as Seen, "X-Relevo-Intent")).toBeUndefined();
  });

  it("opens a session with the access token as a bearer and intent", async () => {
    const { fetchFn, seen } = fake(201, SESSION);
    const result = await openSession(fetchFn, "at_123");
    expect(result.ok).toBe(true);
    const s = seen[0] as Seen;
    expect(s.init.method).toBe("POST");
    expect(header(s, "Authorization")).toBe("Bearer at_123");
    expect(header(s, "X-Relevo-Intent")).toBe("1");
  });

  it("gives the desk's error body on a refusal", async () => {
    const error = { error: "not_on_desk", message: "no", sub: "user_01X" };
    const { fetchFn } = fake(403, error);
    expect(await openSession(fetchFn, "t")).toEqual({
      ok: false,
      status: 403,
      error,
    });
  });

  it("ends a session with intent, and reads a 204 as success", async () => {
    const { fetchFn, seen } = fake(204);
    expect(await endSession(fetchFn)).toEqual({
      ok: true,
      status: 204,
      data: undefined,
    });
    expect(seen[0]?.init.method).toBe("DELETE");
    expect(header(seen[0] as Seen, "X-Relevo-Intent")).toBe("1");
  });

  it("refuses an answer that does not match the desk's schema", async () => {
    const { fetchFn } = fake(200, { handle: "alice" });
    expect(await getSession(fetchFn)).toEqual({
      ok: false,
      status: 200,
      error: null,
    });
    const odd = fake(200, { issuer: "x", client_id: "c", resource: "y" });
    expect((await getLoginClient(odd.fetchFn)).ok).toBe(false);
    expect((await getInbox(fake(200, {}).fetchFn)).ok).toBe(false);
  });

  it("a request that never got an answer is status 0", async () => {
    const fetchFn = (() => Promise.reject(new Error("down"))) as typeof fetch;
    expect(await getSession(fetchFn)).toEqual({
      ok: false,
      status: 0,
      error: null,
    });
  });
});
