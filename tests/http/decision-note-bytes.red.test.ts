/**
 * Red test of a Relevo desk unit: the decision note's cap («2 KiB como mucho» in the README) counts
 * bytes of UTF-8 over HTTP too. A note within the wire's character cap but over 2 KiB in UTF-8 is a
 * person's mistake, so it is `400 bad_request` and writes nothing, never a `500`.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { UnitDraft } from "../../src/desk/store/desk-store.js";
import { SqliteSessionStore } from "../../src/desk/store/session-store.js";
import { unitFixture } from "../desk/store/helpers.js";
import { DeskHttp, JOIN } from "./helpers.js";

const WEB = "https://relevo.example.test";
const OWNED_BY_STORE = ["id", "unit_branch", "state", "approval", "failed_attempts", "credit_weight"];

let desk: DeskHttp;
let sessions: SqliteSessionStore;
beforeEach(async () => {
  desk = await new DeskHttp(undefined, { ...JOIN }, undefined, (d) => {
    sessions = new SqliteSessionStore({ path: ":memory:", clock: () => new Date(d.ms) });
    const verifier = { verify: () => Promise.resolve({ ok: false as const, why: "unused" }) };
    return { verifier, sessions, people: new Map([["user_01PERSON", "alice"]]), webOrigin: WEB };
  }).listen();
});
afterEach(async () => {
  await desk.close();
  sessions.close();
});

describe("a decision note over 2 KiB of UTF-8 over HTTP", () => {
  it("is 400 bad_request and writes nothing", async () => {
    const draft: Record<string, unknown> = { ...unitFixture(1), deps: [] };
    for (const key of OWNED_BY_STORE) delete draft[key];
    const proposed = desk.store.propose(draft as UnitDraft, 50);
    if ("error" in proposed) throw new Error(proposed.error);
    const opened = sessions.open("user_01PERSON", "alice", null);
    if (opened === null) throw new Error("no session");
    const headers = { cookie: `__Host-relevo_session=${opened.token}`, origin: WEB, "x-relevo-intent": "decide" };
    const body = { approved_hash: proposed.approvedHash, note: "€".repeat(2048) };
    const answer = await desk.call("POST", `/desk/v1/units/${proposed.unit.id}/publish`, { agent: false, body, headers });
    const written = desk.store.decisions({}).decisions.length;
    expect({ status: answer.status, error: answer.body.error, written }).toEqual({ status: 400, error: "bad_request", written: 0 });
  });
});
