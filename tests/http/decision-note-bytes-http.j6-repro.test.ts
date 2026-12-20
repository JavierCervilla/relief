/**
 * J6 adversary repro for U-relief-0014: a note over 2 KiB of UTF-8 but under 2048 UTF-16 units passes
 * the HTTP body schema (the shared protocol still counts code units) and then the store refuses it
 * with a throw. The handler does not answer that refusal: the person gets `500 internal_error`, with
 * nothing to say the note was too long. A refusal of the body is a 4xx, never a 500.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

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

describe("U-relief-0014 adversary: a decision note over 2 KiB of UTF-8 over HTTP", () => {
  it("is never a 500", async () => {
    const { id, hash } = propose();
    const answer = await post(`/desk/v1/units/${id}/reject`, { approved_hash: hash, reason: "too_big", note: "€".repeat(2048) });
    expect(answer.status).not.toBe(500);
  });
});
