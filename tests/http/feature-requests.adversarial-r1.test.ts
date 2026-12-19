/**
 * Adversarial pass on feature requests (RELE-71), round 1. It attacks the promise of the README
 * («Peticiones de funcionalidad» and «Requests» in the web), not the patch. `it.fails` is an open
 * hardening (its body asserts the promise); `it` is a probe the desk held.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { loadDeskConfig } from "../../src/desk/config.js";
import { FeatureRequestListSchema, FeatureRequestSchema } from "../../src/desk/feature-request-protocol.js";
import { SqliteSessionStore } from "../../src/desk/store/session-store.js";
import { FakeChecks, FakeGit, FakeRunner } from "../desk/intake-fakes.js";
import { withOpen } from "../../web/src/requests/filter.js";
import { DeskHttp, JOIN, type Answer } from "./helpers.js";

const WEB = "https://relevo.example.test";
const PEOPLE = new Map([["user_01PERSON", "carol"]]);
const INTENT = { origin: WEB, "x-relevo-intent": "decide" };
const PATH = "/desk/v1/feature-requests";
const BODY = { title: "Read the CI log of a red check", problem: "J5 says ci_red; I cannot see why." };

let desk: DeskHttp;
let sessions: SqliteSessionStore;
let carol = "";

beforeEach(async () => {
  const ports = { config: loadDeskConfig("desk.config.json"), git: new FakeGit(), runner: new FakeRunner(), checks: new FakeChecks() };
  const login = (d: DeskHttp) => {
    sessions = new SqliteSessionStore({ path: ":memory:", clock: () => new Date(d.ms) });
    const verifier = { verify: () => Promise.resolve({ ok: false as const, why: "unused" }) };
    return { verifier, sessions, people: PEOPLE, webOrigin: WEB };
  };
  desk = await new DeskHttp(undefined, { ...JOIN }, undefined, login, undefined, ports).listen();
  const opened = sessions.open("user_01PERSON", "carol", null);
  if (opened === null) throw new Error("no session");
  carol = opened.token;
});
afterEach(async () => {
  await desk.close();
  sessions.close();
});

const cookie = (): Record<string, string> => ({ cookie: `__Host-relevo_session=${carol}` });
const ask = (token: string, body: unknown = BODY): Promise<Answer> => desk.call("POST", PATH, { token, body, agent: false });
const asWeb = (path: string): Promise<Answer> => desk.call("GET", path, { agent: false, headers: cookie() });
const mark = (id: string, body: unknown, headers: Record<string, string> = { ...cookie(), ...INTENT }): Promise<Answer> =>
  desk.call("POST", `${PATH}/${id}/decision`, { agent: false, body, headers });

describe("A7 · who asks, who reads, who marks", () => {
  it("the queue is the handle's across its scopes: agent, adversary and proposer of one handle share 5", async () => {
    for (const scope of ["agent", "adversary", "proposer", "agent", "adversary"] as const) {
      expect((await ask(desk.tokens.mint(scope, "alice"))).status).toBe(201);
    }
    expect((await ask(desk.tokens.mint("proposer", "alice"))).status).toBe(429);
    expect((await ask(desk.tokens.mint("agent", "bob"))).status).toBe(201);
  });

  it("two asks of one handle at once, from two scopes, never pass a queue with one place left", async () => {
    for (let i = 0; i < 4; i += 1) expect((await ask(desk.tokens.mint("agent", "alice"))).status).toBe(201);
    const [a, b] = await Promise.all([
      desk.call("POST", PATH, { token: desk.tokens.mint("adversary", "alice"), body: BODY, agent: false, burst: true }),
      desk.call("POST", PATH, { token: desk.tokens.mint("proposer", "alice"), body: BODY, agent: false, burst: true }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 429]);
    expect(desk.store.featureRequests({ handle: "alice", state: "open" })).toHaveLength(5);
  });

  it("an agent token next to a person's cookie is the agent: the mark is 403 and the request stays open", async () => {
    const agent = desk.tokens.mint("agent", "alice");
    const id = FeatureRequestSchema.parse((await ask(agent)).body).id;
    const answer = await desk.call("POST", `${PATH}/${id}/decision`, {
      agent: false,
      token: agent,
      body: { state: "accepted", reason: "self-approved" },
      headers: { ...cookie(), ...INTENT },
    });
    expect(answer.status).toBe(403);
    expect(desk.store.featureRequest(id)?.state).toBe("open");
  });

  it("a person's cookie cannot ask: 403, nothing stored", async () => {
    const answer = await desk.call("POST", PATH, { agent: false, body: BODY, headers: { ...cookie(), ...INTENT } });
    expect(answer.status).toBe(403);
    expect(desk.store.featureRequests({})).toEqual([]);
  });

  it("the mark without the intent header, or from another Origin, is refused and writes nothing", async () => {
    const id = FeatureRequestSchema.parse((await ask(desk.tokens.mint("agent", "alice"))).body).id;
    const noIntent = await mark(id, { state: "accepted", reason: "ok" }, { ...cookie(), origin: WEB });
    const otherOrigin = await mark(id, { state: "accepted", reason: "ok" }, { ...cookie(), ...INTENT, origin: "https://evil.example" });
    expect([noIntent.status, otherOrigin.status].every((s) => s === 403)).toBe(true);
    expect(desk.store.featureRequest(id)?.state).toBe("open");
  });

  it("the body cannot name who marks it nor who asked", async () => {
    const id = FeatureRequestSchema.parse((await ask(desk.tokens.mint("agent", "alice"))).body).id;
    expect((await mark(id, { state: "accepted", reason: "ok", by: "mallory" })).status).toBe(400);
    expect((await ask(desk.tokens.mint("agent", "bob"), { ...BODY, handle: "alice" })).status).toBe(400);
  });

  it("GET on the decision path and an encoded slash in the id are 4xx, never another request", async () => {
    const id = FeatureRequestSchema.parse((await ask(desk.tokens.mint("agent", "alice"))).body).id;
    const reader = desk.tokens.mint("reader");
    const get = await desk.call("GET", `${PATH}/${id}/decision`, { token: reader, agent: false });
    const encoded = await desk.call("GET", `${PATH}/${id}%2Fdecision`, { token: reader, agent: false });
    expect(get.status).toBeGreaterThanOrEqual(400);
    expect(get.status).toBeLessThan(500);
    expect(encoded.status).toBeGreaterThanOrEqual(400);
    expect(encoded.status).toBeLessThan(500);
  });
});

/**
 * Fill the desk with `older` open requests, then `newer` marked ones after them, all through the
 * store (one handle each, so no queue is full). This is a desk some months in: a person marks what
 * comes in, and a few requests were never looked at.
 */
function season(older: number, newer: number): string[] {
  const config = loadDeskConfig("desk.config.json");
  const opened: string[] = [];
  const handle = (i: number) => `agent-${String(i)}`;
  for (let i = 0; i < older; i += 1) {
    const made = desk.store.requestFeature({ repo: config.repo, handle: handle(i), scope: "agent", body: BODY }, 5);
    if (!("request" in made)) throw new Error("not stored");
    opened.push(made.request.id);
  }
  for (let i = 0; i < newer; i += 1) {
    const made = desk.store.requestFeature({ repo: config.repo, handle: handle(1000 + i), scope: "agent", body: BODY }, 5);
    if (!("request" in made)) throw new Error("not stored");
    desk.store.decideFeatureRequest(made.request.id, { by: "carol", state: "dismissed", reason: "not now" });
  }
  return opened;
}

describe("A10 · the 200 cap against the web's «Open» filter", () => {
  // The web's «Requests» screen reads `GET /desk/v1/feature-requests` with no state (use-requests.ts)
  // and filters «Open» from it; the sidebar counts `?state=open` (connection.ts). Once 200 newer
  // requests were marked, an older open one is counted in the sidebar but is in no list a person
  // can open, so nobody can mark it and the agent's place in the queue is never freed.
  // Fixed in RELE-71 round 2: the screen also reads `?state=open` and joins it (withOpen). Permanent gate.
  it("every open request the sidebar counts is in the list the «Requests» screen filters", async () => {
    const opened = season(3, 200);
    const counted = FeatureRequestListSchema.parse((await asWeb(`${PATH}?state=open`)).body).feature_requests;
    const all = FeatureRequestListSchema.parse((await asWeb(PATH)).body).feature_requests;
    const screen = withOpen(all, counted);
    const shownOpen = screen.filter((r) => r.state === "open").map((r) => r.id);
    expect(counted.map((r) => r.id).sort()).toEqual([...opened].sort());
    expect(shownOpen.sort()).toEqual([...opened].sort());
  });

  it("below the cap the screen's «Open» and the sidebar agree", async () => {
    const opened = season(3, 150);
    const screen = FeatureRequestListSchema.parse((await asWeb(PATH)).body).feature_requests;
    expect(screen.filter((r) => r.state === "open").map((r) => r.id).sort()).toEqual([...opened].sort());
  });
});
