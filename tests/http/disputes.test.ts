/**
 * Disputes over HTTP (RELE-30): `GET /desk/v1/repros?status=disputed` for readers and people, and
 * `POST /desk/v1/repros/:id/decision` for a person's session, which writes its decision with the
 * repro's new status and nothing when refused.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DisputePageSchema, ReproDecidedResponseSchema } from "../../src/desk/dispute-protocol.js";
import { ErrorResponseSchema } from "../../src/desk/protocol.js";
import { InboxSchema } from "../../src/desk/readings.js";
import { SqliteDeskStore } from "../../src/desk/store/sqlite-store.js";
import { SqliteSessionStore } from "../../src/desk/store/session-store.js";
import { disputeOn } from "../desk/store/dispute-fixtures.js";
import { DeskHttp, JOIN, type Answer } from "./helpers.js";

const WEB = "https://relevo.example.test";
const PEOPLE = new Map([["user_01PERSON", "alice"]]);
const INTENT = { origin: WEB, "x-relevo-intent": "decide" };
const LIST = "/desk/v1/repros?status=disputed";

let desk: DeskHttp;
let sessions: SqliteSessionStore;
let alice = "";
let reader = "";
beforeEach(async () => {
  desk = await new DeskHttp(undefined, { ...JOIN }, undefined, (d) => {
    sessions = new SqliteSessionStore({ path: ":memory:", clock: () => new Date(d.ms) });
    const verifier = { verify: () => Promise.resolve({ ok: false as const, why: "unused" }) };
    return { verifier, sessions, people: PEOPLE, webOrigin: WEB };
  }).listen();
  const opened = sessions.open("user_01PERSON", "alice", null);
  if (opened === null) throw new Error("no session");
  alice = opened.token;
  reader = desk.tokens.mint("reader");
});
afterEach(async () => {
  await desk.close();
  sessions.close();
});

const store = (): SqliteDeskStore => {
  if (!(desk.store instanceof SqliteDeskStore)) throw new Error("not a sqlite store");
  return desk.store;
};
const get = (path: string, token = reader): Promise<Answer> => desk.call("GET", path, { token, agent: false });

interface DecideOptions {
  headers?: Record<string, string>;
  token?: string;
}

function decide(id: string, body: unknown, options: DecideOptions = {}): Promise<Answer> {
  const cookie = options.token === undefined ? { cookie: `__Host-relevo_session=${alice}` } : {};
  const headers = { ...cookie, ...INTENT, ...options.headers };
  const token = options.token === undefined ? {} : { token: options.token };
  return desk.call("POST", `/desk/v1/repros/${id}/decision`, { agent: false, body, headers, ...token });
}

function expectError(answer: Answer, status: number, error: string): Record<string, unknown> {
  expect({ status: answer.status, error: answer.body.error }).toEqual({ status, error });
  return ErrorResponseSchema.parse(answer.body) as Record<string, unknown>;
}

const decisions = () => desk.store.decisions({}).decisions;

describe("GET /desk/v1/repros", () => {
  it("a reader and a human read the disputes; an agent and an adversary are 403", async () => {
    const d = disputeOn(store(), 1);
    for (const token of [reader, desk.tokens.mint("human")]) {
      const answer = await get(LIST, token);
      expect(answer.status).toBe(200);
      const page = DisputePageSchema.parse(answer.body);
      expect(page.disputes.map((x) => [x.repro_id, x.claim])).toEqual([[d.repros[0], "it breaks tests/x0.adversarial.test.ts"]]);
      expect(page.next_cursor).toBeNull();
    }
    expectError(await desk.call("GET", LIST, { token: desk.agent("bob") }), 403, "forbidden_scope");
    expectError(await get(LIST, desk.tokens.mint("adversary", "eve")), 403, "forbidden_scope");
    expect((await desk.call("GET", LIST, { agent: false })).status).toBe(401);
  });

  it.each([
    ["no status", "/desk/v1/repros"],
    ["another status", "/desk/v1/repros?status=kept"],
    ["an unknown parameter", `${LIST}&unit=U-relief-0001`],
    ["a repeated parameter", `${LIST}&status=disputed`],
    ["an empty cursor", `${LIST}&cursor=`],
    ["a cursor the desk did not give", `${LIST}&cursor=bm9wZQ`],
  ])("%s is 400", async (_name, path) => {
    expectError(await get(path), 400, "bad_request");
  });

  it("the next page follows the cursor", async () => {
    for (let n = 1; n <= 5; n++) disputeOn(store(), n, `agent${n}`, 10);
    disputeOn(store(), 6, "agent6", 1);
    const one = DisputePageSchema.parse((await get(LIST)).body);
    expect(one.disputes).toHaveLength(50);
    const two = DisputePageSchema.parse((await get(`${LIST}&cursor=${one.next_cursor ?? ""}`)).body);
    expect(two.disputes).toHaveLength(1);
    expect(two.next_cursor).toBeNull();
  });

  it("the inbox's disputes carry the claim", async () => {
    disputeOn(store(), 1);
    const inbox = InboxSchema.parse((await get("/desk/v1/inbox")).body);
    expect(inbox.disputes.oldest[0]?.claim).toBe("it breaks tests/x0.adversarial.test.ts");
  });
});

describe("POST /desk/v1/repros/:id/decision", () => {
  it("sustain: 200 with the repro kept and the decision's D-, written with the repro", async () => {
    const d = disputeOn(store(), 1);
    const answer = await decide(d.repros[0] ?? "", { decision: "sustain", note: "it is a real bug" });
    expect(answer.status).toBe(200);
    const body = ReproDecidedResponseSchema.parse(answer.body);
    expect(body).toMatchObject({ repro_id: d.repros[0], status: "kept" });
    expect(decisions().map((x) => [x.id, x.kind, x.repro_id, x.unit_id, x.by, x.note, x.reason, x.approved_hash])).toEqual([
      [body.decision_id, "sustain", d.repros[0], "U-relief-0001", "alice", "it is a real bug", null, null],
    ]);
  });

  it("dismiss: 200 with the repro dismissed; a second decision is 409 already_decided with that D-", async () => {
    const d = disputeOn(store(), 1);
    const first = ReproDecidedResponseSchema.parse((await decide(d.repros[0] ?? "", { decision: "dismiss" })).body);
    expect(first.status).toBe("dismissed");
    const again = expectError(await decide(d.repros[0] ?? "", { decision: "sustain" }), 409, "already_decided");
    expect(again.decision_id).toBe(first.decision_id);
    expect(decisions()).toHaveLength(1);
  });

  it("an unknown repro is 404 and a malformed id or body is 400; none writes a decision", async () => {
    const d = disputeOn(store(), 1);
    expectError(await decide(`R-${"0".repeat(32)}`, { decision: "sustain" }), 404, "not_found");
    expectError(await decide("R-nope", { decision: "sustain" }), 400, "bad_request");
    expectError(await decide(d.repros[0] ?? "", { decision: "publish" }), 400, "bad_request");
    expectError(await decide(d.repros[0] ?? "", { decision: "sustain", reason: "other" }), 400, "bad_request");
    expectError(await decide(d.repros[0] ?? "", { decision: "sustain", note: "x".repeat(2049) }), 400, "bad_request");
    expect(decisions()).toEqual([]);
  });

  it("a desk-token human names nobody: 403; a reader, an agent and an adversary are 403 too", async () => {
    const d = disputeOn(store(), 1);
    const id = d.repros[0] ?? "";
    expectError(await decide(id, { decision: "sustain" }, { token: desk.tokens.mint("human") }), 403, "forbidden_scope");
    for (const token of [reader, desk.agent("bob"), desk.tokens.mint("adversary", "eve")]) {
      expect((await decide(id, { decision: "sustain" }, { token })).status).toBe(403);
    }
    expect(decisions()).toEqual([]);
  });

  it("a session write without the web's Origin or X-Relevo-Intent is 403 forbidden_origin", async () => {
    const d = disputeOn(store(), 1);
    const id = d.repros[0] ?? "";
    expectError(await decide(id, { decision: "dismiss" }, { headers: { origin: "https://evil.example.test" } }), 403, "forbidden_origin");
    expectError(await decide(id, { decision: "dismiss" }, { headers: { "x-relevo-intent": "" } }), 403, "forbidden_origin");
    expect(decisions()).toEqual([]);
  });
});
