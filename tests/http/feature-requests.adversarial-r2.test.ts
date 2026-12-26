/**
 * Adversarial pass on feature requests (RELE-71), round 2. It attacks only the round-1 fix: the
 * «Requests» screen now reads `GET /desk/v1/feature-requests` and `?state=open` and joins them with
 * `withOpen` (web/src/requests/filter.ts), and the README says the screen reads «todas las abiertas».
 * A5 and A10 were open hardenings, fixed since: the web reads every page of the open requests and joins by id.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { loadDeskConfig } from "../../src/desk/config.js";
import { FeatureRequestListSchema, FeatureRequestSchema, type FeatureRequest } from "../../src/desk/feature-request-protocol.js";
import { SqliteSessionStore } from "../../src/desk/store/session-store.js";
import { FakeChecks, FakeGit, FakeRunner } from "../desk/intake-fakes.js";
import type { Fetch } from "../../web/src/api/call.js";
import { countsOf, withOpen } from "../../web/src/requests/filter.js";
import { readRequests } from "../../web/src/requests/read-requests.js";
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
const ask = (token: string): Promise<Answer> => desk.call("POST", PATH, { token, body: BODY, agent: false });
const read = async (path: string): Promise<FeatureRequest[]> =>
  FeatureRequestListSchema.parse((await desk.call("GET", path, { agent: false, headers: cookie() })).body).feature_requests;
/** The web's `fetch`, against this desk as carol; `after` runs once the first answer is in. */
function webFetch(after: () => Promise<unknown> = () => Promise.resolve()): { fetchFn: Fetch; paths: string[] } {
  const paths: string[] = [];
  const fetchFn = async (path: string | URL | Request): Promise<Response> => {
    paths.push(String(path));
    const answer = await desk.call("GET", String(path), { agent: false, headers: cookie() });
    if (paths.length === 1) await after();
    return Response.json(answer.body, { status: answer.status });
  };
  return { fetchFn: fetchFn as Fetch, paths };
}
const screenOf = async (web: { fetchFn: Fetch }): Promise<FeatureRequest[]> => {
  const answer = await readRequests(web.fetchFn);
  if (!answer.ok) throw new Error(`the web got ${String(answer.status)}`);
  return answer.data;
};
const mark = (id: string): Promise<Answer> =>
  desk.call("POST", `${PATH}/${id}/decision`, { agent: false, body: { state: "accepted", reason: "yes" }, headers: { ...cookie(), ...INTENT } });

/** `handles` agents with `each` open requests apiece, the oldest first. */
function openMany(handles: number, each: number): string[] {
  const config = loadDeskConfig("desk.config.json");
  const ids: string[] = [];
  for (let h = 0; h < handles; h += 1) {
    for (let i = 0; i < each; i += 1) {
      const made = desk.store.requestFeature({ repo: config.repo, handle: `agent-${String(h)}`, scope: "agent", body: BODY }, each);
      if (!("request" in made)) throw new Error("not stored");
      ids.push(made.request.id);
    }
  }
  return ids;
}

describe("A5 · the two reads are not one snapshot", () => {
  // Another person (or another tab) can mark a request between the two answers. The join held that
  // request twice, or not at all.
  it("a request marked between the «open» and the full read is listed once, not twice", async () => {
    const id = FeatureRequestSchema.parse((await ask(desk.tokens.mint("agent", "alice"))).body).id;
    const open = await read(`${PATH}?state=open`);
    expect((await mark(id)).status).toBe(200);
    const all = await read(PATH);
    const screen = withOpen(all, open);
    expect(screen.filter((r) => r.id === id)).toHaveLength(1);
    expect(countsOf(screen)).toEqual({ open: 0, accepted: 1, dismissed: 0 });
  });

  it("a request marked between the full and the «open» read is still in some list", async () => {
    const id = FeatureRequestSchema.parse((await ask(desk.tokens.mint("agent", "alice"))).body).id;
    const all = await read(PATH);
    expect((await mark(id)).status).toBe(200);
    const open = await read(`${PATH}?state=open`);
    const screen = withOpen(all, open);
    expect(screen.map((r) => r.id)).toContain(id);
  });

  it("the screen lists it once, with its mark, when it is marked between its own two reads", async () => {
    const id = FeatureRequestSchema.parse((await ask(desk.tokens.mint("agent", "alice"))).body).id;
    const screen = await screenOf(webFetch(() => mark(id)));
    expect(screen.map((r) => [r.id, r.state])).toEqual([[id, "accepted"]]);
  });
});

describe("A10 · «todas las abiertas» against the 200 cap of `?state=open`", () => {
  // One `?state=open` answer has the same LIMIT 200 (feature-request-ops.ts), so with more than 200
  // open at once the oldest one was in no list a person can open: nobody marked it and its agent's
  // place in the queue was never freed. The web now reads on with `before`.
  it("with 205 open requests (41 handles of 5) the oldest one is on the screen", async () => {
    const opened = openMany(41, 5);
    const web = webFetch();
    const screen = await screenOf(web);
    expect(web.paths).toEqual([`${PATH}?state=open`, `${PATH}?state=open&before=${opened[5] ?? ""}`, PATH]);
    expect(new Set(screen.map((r) => r.id)).size).toBe(screen.length);
    const shown = new Set(screen.filter((r) => r.state === "open").map((r) => r.id));
    expect(opened.filter((id) => !shown.has(id))).toEqual([]);
  });

  it("at exactly 200 open the screen shows every one of them, once", async () => {
    const opened = openMany(40, 5);
    const screen = withOpen(await read(PATH), await read(`${PATH}?state=open`));
    const shown = screen.filter((r) => r.state === "open").map((r) => r.id);
    expect(shown.sort()).toEqual([...opened].sort());
  });
});

describe("A1 · the join's edges", () => {
  it("an empty desk is an empty screen with zero counts", async () => {
    const screen = withOpen(await read(PATH), await read(`${PATH}?state=open`));
    expect(screen).toEqual([]);
    expect(countsOf(screen)).toEqual({ open: 0, accepted: 0, dismissed: 0 });
  });

  it("with no race, every id is listed once and the counts add up to the desk", async () => {
    const ids = openMany(3, 2);
    expect((await mark(ids[0] ?? "")).status).toBe(200);
    const screen = withOpen(await read(PATH), await read(`${PATH}?state=open`));
    expect(new Set(screen.map((r) => r.id)).size).toBe(screen.length);
    expect(countsOf(screen)).toEqual({ open: 5, accepted: 1, dismissed: 0 });
  });
});
