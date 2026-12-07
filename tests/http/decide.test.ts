/**
 * Publish, reject and withdraw over HTTP (RELE-40): a person's session decides, the decision record
 * gets the decision in the same transaction, and no refusal writes one.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { approvalHash } from "../../src/desk/approval-hash.js";
import { DecidedResponseSchema } from "../../src/desk/decide-protocol.js";
import { ErrorResponseSchema, MAX_DECISION_NOTE } from "../../src/desk/protocol.js";
import type { UnitDraft } from "../../src/desk/store/desk-store.js";
import { SqliteSessionStore } from "../../src/desk/store/session-store.js";
import { SESSION_BURST } from "../../src/http/rate-limit.js";
import { unitFixture } from "../desk/store/helpers.js";
import { DeskHttp, JOIN, type Answer } from "./helpers.js";

const WEB = "https://relevo.example.test";
const PEOPLE = new Map([
  ["user_01PERSON", "alice"],
  ["user_02CRED", "glpat-dev"],
]);
const OWNED_BY_STORE = ["id", "unit_branch", "state", "approval", "failed_attempts", "credit_weight"];
const INTENT = { origin: WEB, "x-relevo-intent": "decide" };

let desk: DeskHttp;
let sessions: SqliteSessionStore;
let alice = "";
beforeEach(async () => {
  desk = await new DeskHttp(undefined, { ...JOIN }, undefined, (d) => {
    sessions = new SqliteSessionStore({ path: ":memory:", clock: () => new Date(d.ms) });
    const verifier = { verify: () => Promise.resolve({ ok: false as const, why: "unused" }) };
    return { verifier, sessions, people: PEOPLE, webOrigin: WEB };
  }).listen();
  alice = cookieOf("user_01PERSON", "alice");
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

interface DecideOptions {
  cookie?: string;
  headers?: Record<string, string>;
  token?: string;
}

function decide(id: string, verb: string, body: unknown, options: DecideOptions = {}): Promise<Answer> {
  const cookie = options.token === undefined ? { cookie: `__Host-relevo_session=${options.cookie ?? alice}` } : {};
  const headers = { ...cookie, ...INTENT, ...options.headers };
  const token = options.token === undefined ? {} : { token: options.token };
  return desk.call("POST", `/desk/v1/units/${id}/${verb}`, { agent: false, body, headers, ...token });
}

function expectError(answer: Answer, status: number, error: string): Record<string, unknown> {
  expect({ status: answer.status, error: answer.body.error }).toEqual({ status, error });
  return ErrorResponseSchema.parse(answer.body) as Record<string, unknown>;
}

function decided(answer: Answer) {
  expect({ status: answer.status, error: answer.body.error }).toEqual({ status: 200, error: undefined });
  return DecidedResponseSchema.parse(answer.body);
}

const decisions = () => desk.store.decisions({}).decisions;

describe("POST /desk/v1/units/:id/publish", () => {
  it("a person's session publishes: the unit opens and the decision is signed with their handle and sub", async () => {
    const { id, hash } = propose();
    const answer = decided(await decide(id, "publish", { approved_hash: hash, note: "Good red test." }));
    expect(answer).toMatchObject({ unit_id: id, state: "open" });
    expect(desk.store.unit(id)?.approval).toMatchObject({ decision_ref: answer.decision_id, approved_by: "alice" });
    expect(decisions()).toEqual([
      expect.objectContaining({ id: answer.decision_id, kind: "publish", by: "alice", sub: "user_01PERSON", note: "Good red test." }),
    ]);
  });

  it("a stale hash is 409 stale_hash with the current hash, and writes nothing", async () => {
    const { id, hash } = propose();
    const body = expectError(await decide(id, "publish", { approved_hash: "0".repeat(64) }), 409, "stale_hash");
    expect(body.approval_hash).toBe(hash);
    expect(decisions()).toEqual([]);
  });

  it("publishing twice is 409 already_decided with the D- of the first", async () => {
    const { id, hash } = propose();
    const first = decided(await decide(id, "publish", { approved_hash: hash }));
    const body = expectError(await decide(id, "publish", { approved_hash: hash }), 409, "already_decided");
    expect(body.decision_id).toBe(first.decision_id);
    expect(decisions()).toHaveLength(1);
  });

  it("a person whose handle looks like a credential is refused with 403, never a 500", async () => {
    const { id, hash } = propose();
    const cookie = cookieOf("user_02CRED", "glpat-dev");
    expectError(await decide(id, "publish", { approved_hash: hash }, { cookie }), 403, "forbidden_scope");
    expect({ state: desk.store.unit(id)?.state, decisions: decisions() }).toEqual({ state: "proposed", decisions: [] });
  });
});

describe("POST /desk/v1/units/:id/reject", () => {
  it("a proposed unit is withdrawn with a reject decision and its reason", async () => {
    const { id, hash } = propose();
    const answer = decided(await decide(id, "reject", { approved_hash: hash, reason: "ambiguous_spec" }));
    expect(answer).toMatchObject({ unit_id: id, state: "withdrawn" });
    expect(decisions()).toEqual([
      expect.objectContaining({ kind: "reject", reason: "ambiguous_spec", approved_hash: hash, by: "alice" }),
    ]);
  });

  it.each(["obsolete", "anything", ""])("reason %j is not a reject code: 400", async (reason) => {
    const { id, hash } = propose();
    expectError(await decide(id, "reject", { approved_hash: hash, reason }), 400, "bad_request");
  });

  it("without approved_hash it is 400", async () => {
    const { id } = propose();
    expectError(await decide(id, "reject", { reason: "too_big" }), 400, "bad_request");
  });

  it("a seeded open unit (no person decided it) is 409 wrong_state with its state", async () => {
    desk.store.seed(unitFixture(1));
    const hash = approvalHash(desk.store.unit("U-relief-0001")!);
    const body = expectError(await decide("U-relief-0001", "reject", { approved_hash: hash, reason: "other" }), 409, "wrong_state");
    expect(body.state).toBe("open");
  });
});

describe("POST /desk/v1/units/:id/withdraw", () => {
  it("a circulating unit is withdrawn with a withdraw decision", async () => {
    desk.store.seed(unitFixture(1));
    const answer = decided(await decide("U-relief-0001", "withdraw", { reason: "blocked", note: "Waiting on upstream." }));
    expect(answer).toMatchObject({ unit_id: "U-relief-0001", state: "withdrawn" });
    expect(decisions()).toEqual([
      expect.objectContaining({ kind: "withdraw", reason: "blocked", note: "Waiting on upstream.", approved_hash: null }),
    ]);
  });

  it("withdrawing twice is 409 already_decided with the D- of the withdraw", async () => {
    desk.store.seed(unitFixture(1));
    const first = decided(await decide("U-relief-0001", "withdraw", { reason: "duplicate" }));
    const body = expectError(await decide("U-relief-0001", "withdraw", { reason: "duplicate" }), 409, "already_decided");
    expect(body.decision_id).toBe(first.decision_id);
  });

  it("a reject code that is not a withdraw code is 400", async () => {
    desk.store.seed(unitFixture(1));
    expectError(await decide("U-relief-0001", "withdraw", { reason: "too_big" }), 400, "bad_request");
  });
});

describe("every decision route", () => {
  const VERBS = ["publish", "reject", "withdraw"] as const;
  const bodyOf = (verb: string, hash: string) =>
    verb === "withdraw" ? { reason: "other" } : verb === "reject" ? { approved_hash: hash, reason: "other" } : { approved_hash: hash };

  it.each(VERBS)("%s: an unknown unit is 404 and a malformed id 400", async (verb) => {
    expectError(await decide("U-relief-0099", verb, bodyOf(verb, "0".repeat(64))), 404, "not_found");
    expectError(await decide("nope", verb, bodyOf(verb, "0".repeat(64))), 400, "bad_request");
  });

  it.each(VERBS)("%s: an unknown field, a note over the cap, or no JSON is 400 and writes nothing", async (verb) => {
    const { id, hash } = propose();
    expectError(await decide(id, verb, { ...bodyOf(verb, hash), extra: 1 }), 400, "bad_request");
    expectError(await decide(id, verb, { ...bodyOf(verb, hash), note: "x".repeat(MAX_DECISION_NOTE + 1) }), 400, "bad_request");
    expectError(await decide(id, verb, undefined), 400, "bad_request");
    expect(decisions()).toEqual([]);
  });

  it.each(VERBS)("%s: a reader, an agent and an adversary are 403", async (verb) => {
    const { id, hash } = propose();
    for (const token of [desk.tokens.mint("reader"), desk.agent("bob"), desk.tokens.mint("adversary", "eve")]) {
      expectError(await decide(id, verb, bodyOf(verb, hash), { token }), 403, "forbidden_scope");
    }
    expect(decisions()).toEqual([]);
  });

  it.each(VERBS)("%s: a desk-token human names no person, so it cannot decide: 403", async (verb) => {
    const { id, hash } = propose();
    expectError(await decide(id, verb, bodyOf(verb, hash), { token: desk.tokens.mint("human") }), 403, "forbidden_scope");
    expect(decisions()).toEqual([]);
  });

  it.each(VERBS)("%s: a session write without the web's Origin or X-Relevo-Intent is 403 forbidden_origin", async (verb) => {
    const { id, hash } = propose();
    const body = bodyOf(verb, hash);
    expectError(await decide(id, verb, body, { headers: { origin: "https://evil.example.test" } }), 403, "forbidden_origin");
    expectError(await decide(id, verb, body, { headers: { "x-relevo-intent": "" } }), 403, "forbidden_origin");
    expect(decisions()).toEqual([]);
  });

  it("a session spends its burst budget on decisions too", async () => {
    desk.store.seed(unitFixture(1));
    const statuses: number[] = [];
    for (let i = 0; i <= SESSION_BURST; i++) {
      const answer = await desk.call("POST", "/desk/v1/units/U-relief-0001/withdraw", {
        agent: false,
        burst: true,
        body: { reason: "other" },
        headers: { cookie: `__Host-relevo_session=${alice}`, ...INTENT },
      });
      statuses.push(answer.status);
    }
    expect(statuses.at(-1)).toBe(429);
  });
});
