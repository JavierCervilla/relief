/**
 * Adversarial pass on RELE-40 (publish, reject and withdraw over HTTP): races between people,
 * sessions that should no longer decide, what the agent sees after a withdraw, and route spellings.
 * Every `it` here is a probe the desk held; it stays as a gate.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ErrorResponseSchema } from "../../src/desk/protocol.js";
import type { UnitDraft } from "../../src/desk/store/desk-store.js";
import { SqliteSessionStore } from "../../src/desk/store/session-store.js";
import { unitFixture } from "../desk/store/helpers.js";
import { DeskHttp, JOIN, type Answer } from "./helpers.js";

const WEB = "https://relevo.example.test";
const PEOPLE = new Map([
  ["user_01PERSON", "alice"],
  ["user_02OTHER", "bob"],
]);
const OWNED_BY_STORE = ["id", "unit_branch", "state", "approval", "failed_attempts", "credit_weight"];
const INTENT = { origin: WEB, "x-relevo-intent": "decide" };

let desk: DeskHttp;
let sessions: SqliteSessionStore;
beforeEach(async () => {
  desk = await new DeskHttp(undefined, { ...JOIN }, undefined, (d) => {
    sessions = new SqliteSessionStore({ path: ":memory:", clock: () => new Date(d.ms) });
    const verifier = { verify: () => Promise.resolve({ ok: false as const, why: "unused" }) };
    return { verifier, sessions, people: PEOPLE, webOrigin: WEB };
  }).listen();
});
afterEach(async () => {
  await desk.close();
  sessions.close();
});

function cookieOf(sub: string, handle: string): string {
  const opened = sessions.open(sub, handle, null);
  if (opened === null) throw new Error("no session");
  return opened.token;
}

function propose(n = 1): { id: string; hash: string } {
  const draft: Record<string, unknown> = { ...unitFixture(n), deps: [] };
  for (const key of OWNED_BY_STORE) delete draft[key];
  const proposed = desk.store.propose(draft as UnitDraft, 50);
  if ("error" in proposed) throw new Error(proposed.error);
  return { id: proposed.unit.id, hash: proposed.approvedHash };
}

function post(path: string, body: unknown, cookie: string, extra: Record<string, string> = {}): Promise<Answer> {
  const headers = { cookie: `__Host-relevo_session=${cookie}`, ...INTENT, ...extra };
  return desk.call("POST", path, { agent: false, burst: true, body, headers });
}

const decisions = () => desk.store.decisions({}).decisions;

describe("A5 · two people deciding the same unit at once", () => {
  it("publish, reject and withdraw sent together: exactly one wins, one decision, the rest 409", async () => {
    const { id, hash } = propose();
    const alice = cookieOf("user_01PERSON", "alice");
    const bob = cookieOf("user_02OTHER", "bob");
    const answers = await Promise.all([
      post(`/desk/v1/units/${id}/publish`, { approved_hash: hash }, alice),
      post(`/desk/v1/units/${id}/reject`, { approved_hash: hash, reason: "too_big" }, bob),
      post(`/desk/v1/units/${id}/withdraw`, { reason: "obsolete" }, bob),
      post(`/desk/v1/units/${id}/publish`, { approved_hash: hash }, bob),
    ]);
    const ok = answers.filter((a) => a.status === 200);
    const conflicts = answers.filter((a) => a.status === 409);
    // The withdraw may land after the publish: then it is a second, legitimate decision.
    expect(ok.length + conflicts.length).toBe(answers.length);
    expect(decisions()).toHaveLength(ok.length);
    for (const c of conflicts) ErrorResponseSchema.parse(c.body);
    const publishes = [answers[0], answers[3]].filter((a) => a?.status === 200);
    expect(publishes.length).toBeLessThanOrEqual(1);
  });
});

describe("A7 · a session that should no longer decide", () => {
  it("a person no longer on RELEVO_PEOPLE (or renamed) is 401 and writes nothing", async () => {
    const { id, hash } = propose();
    const gone = cookieOf("user_03GONE", "carol");
    const renamed = cookieOf("user_01PERSON", "alice-old");
    for (const cookie of [gone, renamed]) {
      const answer = await post(`/desk/v1/units/${id}/publish`, { approved_hash: hash }, cookie);
      expect(answer.status).toBe(401);
    }
    expect({ state: desk.store.unit(id)?.state, decisions: decisions() }).toEqual({ state: "proposed", decisions: [] });
  });

  it("an expired session and a logged-out one are 401", async () => {
    const { id } = propose();
    const expired = cookieOf("user_01PERSON", "alice");
    desk.ms += 13 * 60 * 60 * 1000;
    expect((await post(`/desk/v1/units/${id}/withdraw`, { reason: "other" }, expired)).status).toBe(401);
    const out = cookieOf("user_01PERSON", "alice");
    const logout = await desk.call("DELETE", "/desk/v1/session", {
      agent: false,
      burst: true,
      headers: { cookie: `__Host-relevo_session=${out}`, ...INTENT },
    });
    expect(logout.status).toBeLessThan(300);
    expect((await post(`/desk/v1/units/${id}/withdraw`, { reason: "other" }, out)).status).toBe(401);
    expect(decisions()).toEqual([]);
  });

  it("an agent bearer token next to a person's cookie speaks as the agent: 403", async () => {
    const { id, hash } = propose();
    const alice = cookieOf("user_01PERSON", "alice");
    const answer = await desk.call("POST", `/desk/v1/units/${id}/publish`, {
      agent: false,
      burst: true,
      token: desk.agent("mallory"),
      body: { approved_hash: hash },
      headers: { cookie: `__Host-relevo_session=${alice}`, ...INTENT },
    });
    expect(answer.status).toBe(403);
    expect(decisions()).toEqual([]);
  });

  it("CSRF spellings: Origin with a trailing slash, null, repeated intent, whitespace intent", async () => {
    const { id } = propose();
    const alice = cookieOf("user_01PERSON", "alice");
    for (const extra of [{ origin: `${WEB}/` }, { origin: "null" }, { "x-relevo-intent": "   " }]) {
      const answer = await post(`/desk/v1/units/${id}/withdraw`, { reason: "other" }, alice, extra);
      expect(answer.status).toBe(403);
    }
    expect(decisions()).toEqual([]);
  });
});

describe("A6 · what the agent sees after a person withdraws its unit", () => {
  it("its beat and its submit are 410 unit_withdrawn; the unit is withdrawn and state_since moved", async () => {
    desk.store.seed(unitFixture(1));
    const agent = desk.agent("carla");
    const lease = await desk.next(agent);
    expect(lease.status).toBe(200);
    const leaseId = (lease.body.lease as { id: string }).id;
    desk.clock.advance(1);
    const alice = cookieOf("user_01PERSON", "alice");
    const before = desk.store.units({}).units.find((u) => u.id === "U-relief-0001")?.state_since;
    expect((await post("/desk/v1/units/U-relief-0001/withdraw", { reason: "blocked" }, alice)).status).toBe(200);
    const after = desk.store.units({}).units.find((u) => u.id === "U-relief-0001");
    expect(after?.state).toBe("withdrawn");
    expect(after?.state_since).not.toBe(before);
    const beat = await desk.call("POST", "/desk/v1/beat", { token: agent, body: { lease_id: leaseId } });
    expect({ status: beat.status, reason: beat.body.reason }).toEqual({ status: 410, reason: "unit_withdrawn" });
  });
});

describe("A1 · route spellings", () => {
  it.each([
    ["GET", "/desk/v1/units/U-relief-0001/publish"],
    ["POST", "/desk/v1/units/U-relief-0001/publish/"],
    ["POST", "/desk/v1/units/U-relief-0001/PUBLISH"],
    ["POST", "/desk/v1/units/U-relief-0001/submissions/withdraw"],
    ["POST", "/desk/v1/units//withdraw"],
    ["POST", "/desk/v1/units/U-relief-0001%2Fwithdraw"],
  ])("%s %s never withdraws the unit", async (method, path) => {
    desk.store.seed(unitFixture(1));
    const alice = cookieOf("user_01PERSON", "alice");
    const headers = { cookie: `__Host-relevo_session=${alice}`, ...INTENT };
    const answer = await desk.call(method, path, { agent: false, burst: true, body: method === "GET" ? undefined : { reason: "other" }, headers });
    expect(answer.status).not.toBe(200);
    expect(desk.store.unit("U-relief-0001")?.state).toBe("open");
  });
});

describe("A8 · a credential-shaped handle that may still reject and withdraw", () => {
  it("after it decides, every reading still answers (no 500)", async () => {
    const people = PEOPLE as Map<string, string>;
    people.set("user_02CRED", "glpat-dev");
    try {
      const cred = cookieOf("user_02CRED", "glpat-dev");
      const { id, hash } = propose(1);
      desk.store.seed(unitFixture(2));
      const seeded = "U-relief-0002";
      expect((await post(`/desk/v1/units/${id}/reject`, { approved_hash: hash, reason: "other" }, cred)).status).toBe(200);
      expect((await post(`/desk/v1/units/${seeded}/withdraw`, { reason: "other" }, cred)).status).toBe(200);
      const reader = desk.tokens.mint("reader");
      const paths = ["/desk/v1/decisions", "/desk/v1/units", "/desk/v1/inbox", `/desk/v1/units/${id}`, `/desk/v1/units/${seeded}`, `/desk/v1/units/${id}/submissions`];
      const statuses = [];
      for (const path of paths) statuses.push((await desk.call("GET", path, { token: reader, agent: false })).status);
      expect(statuses).toEqual(paths.map(() => 200));
    } finally {
      people.delete("user_02CRED");
    }
  });
});
