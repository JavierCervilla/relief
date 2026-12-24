/**
 * Adversarial pass on RELE-40, round 3 (qa-adversario), over HTTP: bodies that try to speak for
 * someone else or cross the two reason lists, and what the queue hands out after a withdraw. Every
 * `it` here is a probe the desk held; it stays as a gate.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ErrorResponseSchema } from "../../src/desk/protocol.js";
import type { UnitDraft } from "../../src/desk/store/desk-store.js";
import { SqliteSessionStore } from "../../src/desk/store/session-store.js";
import { unitFixture } from "../desk/store/helpers.js";
import { DeskHttp, JOIN, type Answer } from "./helpers.js";

const WEB = "https://relevo.example.test";
const PEOPLE = new Map([["user_01PERSON", "alice"]]);
const OWNED_BY_STORE = ["id", "unit_branch", "state", "approval", "failed_attempts", "credit_weight"];
const INTENT = { origin: WEB, "x-relevo-intent": "decide" };

let desk: DeskHttp;
let sessions: SqliteSessionStore;
let alice: string;
beforeEach(async () => {
  desk = await new DeskHttp(undefined, { ...JOIN }, undefined, (d) => {
    sessions = new SqliteSessionStore({ path: ":memory:", clock: () => new Date(d.ms) });
    const verifier = { verify: () => Promise.resolve({ ok: false as const, why: "unused" }) };
    return { verifier, sessions, people: PEOPLE, webOrigin: WEB };
  }).listen();
  const opened = sessions.open("user_01PERSON", "alice", null);
  if (opened === null) throw new Error("no session");
  alice = opened.token;
});
afterEach(async () => {
  await desk.close();
  sessions.close();
});

function propose(): { id: string; hash: string } {
  const draft: Record<string, unknown> = { ...unitFixture(1), deps: [] };
  for (const key of OWNED_BY_STORE) delete draft[key];
  const proposed = desk.store.propose(draft as UnitDraft, 50);
  if ("error" in proposed) throw new Error(proposed.error);
  return { id: proposed.unit.id, hash: proposed.approvedHash };
}

function post(path: string, body: unknown): Promise<Answer> {
  const headers = { cookie: `__Host-relevo_session=${alice}`, ...INTENT };
  return desk.call("POST", path, { agent: false, burst: true, body, headers });
}

const decisions = () => desk.store.decisions({}).decisions;

describe("A2 · bodies that speak for someone else or cross the reason lists", () => {
  it("every one is 400 with the contract's error, and nothing is written", async () => {
    const { id, hash } = propose();
    const bodies: [string, unknown][] = [
      ["publish", { approved_hash: hash, by: "mallory" }],
      ["publish", { approved_hash: hash, sub: "user_09MALLORY" }],
      ["publish", { approved_hash: hash, reason: "other" }],
      ["publish", { approved_hash: hash.toUpperCase() }],
      ["publish", { approved_hash: hash, note: "token ghp_" + "a".repeat(36) }],
      ["reject", { approved_hash: hash, reason: "obsolete" }],
      ["reject", { approved_hash: hash, reason: "Too_Big" }],
      ["reject", { approved_hash: hash }],
      ["withdraw", { reason: "too_big" }],
      ["withdraw", { reason: "obsolete", approved_hash: hash }],
      ["withdraw", { reason: "obsolete", note: "a\u202eb" }],
    ];
    const seen = [];
    for (const [action, body] of bodies) {
      const answer = await post(`/desk/v1/units/${id}/${action}`, body);
      seen.push(`${action} ${answer.status}`);
      ErrorResponseSchema.parse(answer.body);
    }
    expect(seen).toEqual(bodies.map(([action]) => `${action} 400`));
    expect({ state: desk.store.unit(id)?.state, decisions: decisions() }).toEqual({ state: "proposed", decisions: [] });
  });
});

describe("A6 · the queue after a person withdraws a leased unit", () => {
  it("no other agent is handed the withdrawn unit", async () => {
    desk.store.seed(unitFixture(1));
    const carla = desk.agent("carla");
    expect((await desk.next(carla)).status).toBe(200);
    expect((await post("/desk/v1/units/U-relief-0001/withdraw", { reason: "obsolete" })).status).toBe(200);
    desk.clock.advance(120);
    const answer = await desk.next(desk.agent("dora"));
    const lease = answer.body.lease as { unit?: { id?: string } } | null | undefined;
    expect(lease?.unit?.id ?? null).not.toBe("U-relief-0001");
    expect(desk.store.unit("U-relief-0001")?.state).toBe("withdrawn");
  });
});
