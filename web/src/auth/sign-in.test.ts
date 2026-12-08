import { describe, expect, it } from "vitest";

import { PENDING_KEY, peekPending } from "./pending.js";
import { s256 } from "./pkce.js";
import { finishSignIn, startSignIn, type SignInDeps } from "./sign-in.js";

const ISSUER = "https://auth.example.test";
const CLIENT = {
  issuer: ISSUER,
  client_id: "client_01WEB",
  resource: "https://desk.example.test",
};
const META = {
  authorization_endpoint: `${ISSUER}/oauth2/authorize`,
  token_endpoint: `${ISSUER}/oauth2/token`,
};
const SESSION = { handle: "alice", expires_at: "2026-12-08T15:00:00.000Z" };

type Answer = [number, unknown];
interface Call {
  url: string;
  init: RequestInit | undefined;
}

function desk(routes: Record<string, Answer>) {
  const calls: Call[] = [];
  const fetchFn = (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const [status, body] = routes[url] ?? [404, { error: "not_found" }];
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
  return { fetchFn: fetchFn as typeof fetch, calls };
}

function memory(): SignInDeps["store"] {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const WELL_KNOWN = `${ISSUER}/.well-known/oauth-authorization-server`;
const BASE: Record<string, Answer> = {
  "/desk/v1/login": [200, CLIENT],
  [WELL_KNOWN]: [200, META],
  [META.token_endpoint]: [200, { access_token: "at_1" }],
  "/desk/v1/session": [201, SESSION],
};

function deps(routes: Record<string, Answer> = BASE) {
  const d = desk(routes);
  const store = memory();
  const origin = "https://relevo.example.test";
  return { deps: { fetch: d.fetchFn, store, origin }, calls: d.calls, store };
}

async function started(routes: Record<string, Answer> = BASE) {
  const run = deps(routes);
  const start = await startSignIn(run.deps, "/disputes");
  const pending = peekPending(run.store);
  if (start.kind !== "go" || pending === null) throw new Error("no start");
  return { ...run, url: new URL(start.url), pending };
}

describe("startSignIn", () => {
  it("sends the browser to the issuer with an S256 PKCE challenge", async () => {
    const { url, pending } = await started();
    expect(url.origin + url.pathname).toBe(META.authorization_endpoint);
    const q = url.searchParams;
    expect(q.get("client_id")).toBe("client_01WEB");
    expect(q.get("redirect_uri")).toBe("https://relevo.example.test/sign-in");
    expect(q.get("code_challenge_method")).toBe("S256");
    expect(q.get("code_challenge")).toBe(await s256(pending.verifier));
    expect(q.get("state")).toBe(pending.state);
    expect(q.get("resource")).toBe(CLIENT.resource);
    expect(pending.next).toBe("/disputes");
  });

  it("starts nothing when the desk has no web login", async () => {
    const run = deps({ ...BASE, "/desk/v1/login": [404, {}] });
    expect(await startSignIn(run.deps, "/")).toEqual({ kind: "unavailable" });
  });

  it("tells a failed connection apart from a desk without login", async () => {
    const run = deps();
    const down = (() => Promise.reject(new Error("down"))) as typeof fetch;
    const offline = { ...run.deps, fetch: down };
    expect(await startSignIn(offline, "/")).toEqual({ kind: "offline" });
    const busy = deps({ ...BASE, "/desk/v1/login": [503, {}] });
    expect(await startSignIn(busy.deps, "/")).toEqual({ kind: "offline" });
    const issuerDown = deps({ ...BASE, [WELL_KNOWN]: [502, {}] });
    expect(await startSignIn(issuerDown.deps, "/")).toEqual({ kind: "offline" });
  });

  it("refuses endpoints on another origin than the issuer", async () => {
    const meta = { ...META, token_endpoint: "https://evil.test/token" };
    const run = deps({ ...BASE, [WELL_KNOWN]: [200, meta] });
    expect(await startSignIn(run.deps, "/")).toEqual({ kind: "offline" });
    expect(run.store.getItem(PENDING_KEY)).toBeNull();
  });
});

describe("finishSignIn", () => {
  it("trades the code with the verifier, then the token for a session", async () => {
    const run = await started();
    const q = new URLSearchParams({ code: "c1", state: run.pending.state });
    const result = await finishSignIn(run.deps, q);
    expect(result).toEqual({ kind: "signed-in", next: "/disputes" });
    const trade = run.calls.find((c) => c.url === META.token_endpoint);
    const form = new URLSearchParams(String(trade?.init?.body));
    expect(form.get("code_verifier")).toBe(run.pending.verifier);
    expect(form.get("code")).toBe("c1");
    const open = run.calls.filter((c) => c.url === "/desk/v1/session");
    const headers = open[0]?.init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer at_1");
    expect(run.store.getItem(PENDING_KEY)).toBeNull();
  });

  it("refuses a state that is not the one it sent, and uses it up", async () => {
    const run = await started();
    const q = new URLSearchParams({ code: "c1", state: "other" });
    expect(await finishSignIn(run.deps, q)).toEqual({ kind: "failed" });
    const again = new URLSearchParams({ code: "c1", state: run.pending.state });
    expect(await finishSignIn(run.deps, again)).toEqual({ kind: "failed" });
    expect(run.calls.some((c) => c.url === META.token_endpoint)).toBe(false);
  });

  it("names the sub when the desk does not list this person", async () => {
    const refused = { error: "not_on_desk", message: "no", sub: "user_01X" };
    const run = await started({ ...BASE, "/desk/v1/session": [403, refused] });
    const q = new URLSearchParams({ code: "c1", state: run.pending.state });
    expect(await finishSignIn(run.deps, q)).toEqual({
      kind: "not-on-desk",
      sub: "user_01X",
    });
  });

  it("waits out the desk's Retry-After once, then signs in", async () => {
    const run = await started();
    const slow = { error: "rate_limited", message: "m", retry_after_s: 2 };
    let posts = 0;
    const waited: number[] = [];
    const fetchFn = ((url: string, init?: RequestInit) => {
      const first = url === "/desk/v1/session" && init?.method === "POST" &&
        ++posts === 1;
      return first
        ? Promise.resolve(new Response(JSON.stringify(slow), { status: 429 }))
        : run.deps.fetch(url, init);
    }) as typeof fetch;
    const wait = (ms: number) => {
      waited.push(ms);
      return Promise.resolve();
    };
    const q = new URLSearchParams({ code: "c1", state: run.pending.state });
    const result = await finishSignIn({ ...run.deps, fetch: fetchFn, wait }, q);
    expect(result).toEqual({ kind: "signed-in", next: "/disputes" });
    expect({ posts, waited }).toEqual({ posts: 2, waited: [2000] });
  });

  it("does not wait out a long Retry-After", async () => {
    const slow = { error: "rate_limited", message: "m", retry_after_s: 60 };
    const run = await started({ ...BASE, "/desk/v1/session": [429, slow] });
    const q = new URLSearchParams({ code: "c1", state: run.pending.state });
    const wait = () => Promise.reject(new Error("must not wait"));
    expect(await finishSignIn({ ...run.deps, wait }, q)).toEqual({
      kind: "failed",
    });
  });

  it("fails when the issuer refuses the code", async () => {
    const token = { [META.token_endpoint]: [400, {}] as Answer };
    const run = await started({ ...BASE, ...token });
    const q = new URLSearchParams({ code: "c1", state: run.pending.state });
    expect(await finishSignIn(run.deps, q)).toEqual({ kind: "failed" });
  });
});
