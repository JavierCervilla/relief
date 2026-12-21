/**
 * Red test of a Relevo desk unit: a token minted in «Tokens» answers to the person whose session
 * minted it, so that person's adversary token is never offered a submission of that person's agent
 * token. Another person's adversary still is.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Judgement } from "../../src/desk/store/desk-store.js";
import { SqliteSessionStore } from "../../src/desk/store/session-store.js";
import type { SqliteDeskStore } from "../../src/desk/store/sqlite-store.js";
import { IssuedTokenSchema, MintedTokenSchema } from "../../src/desk/token-protocol.js";
import { leaseId, next, unitFixture } from "../desk/store/helpers.js";
import { DeskHttp, JOIN } from "./helpers.js";

const WEB = "https://relevo.example.test";
const INTENT = { origin: WEB, "x-relevo-intent": "tokens" };
const HEAD = "1".repeat(40);
const FIVE = (["J1", "J2", "J3", "J4", "J5"] as const).map((step) => ({ step, status: "pass" as const }));
const PASSED: Judgement = {
  verdict: null,
  reason: null,
  steps: [...FIVE.slice(0, 3), ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }))],
};
const GREEN: Judgement = { verdict: null, reason: null, steps: [...FIVE, { step: "J6", status: "pending" }] };

let desk: DeskHttp;
let sessions: SqliteSessionStore;
beforeEach(async () => {
  desk = await new DeskHttp(undefined, { ...JOIN }, undefined, (d) => {
    sessions = new SqliteSessionStore({ path: ":memory:", clock: () => new Date(d.ms) });
    const verifier = { verify: () => Promise.resolve({ ok: false as const, why: "unused" }) };
    const people = new Map([["user_01ALICE", "alice"], ["user_02BOB", "bob"]]);
    return { verifier, sessions, people, webOrigin: WEB };
  }).listen();
});
afterEach(async () => {
  await desk.close();
  sessions.close();
});

interface Minted {
  token: string;
  handle: string;
}

/** A token `sub`'s session mints in «Tokens». */
async function minted(sub: string, person: string, scope: "agent" | "adversary" | "issuer"): Promise<Minted> {
  const opened = sessions.open(sub, person, null);
  if (opened === null) throw new Error("no session");
  const headers = { cookie: `__Host-relevo_session=${opened.token}`, ...INTENT };
  const answer = await desk.call("POST", "/desk/v1/tokens", { agent: false, body: { scope, handle: "Claude" }, headers });
  const { token, listing } = MintedTokenSchema.parse(answer.body);
  return { token, handle: listing.handle ?? "" };
}

/** A token the issuer `issuer` issues. */
async function issued(issuer: Minted, scope: "agent" | "adversary"): Promise<Minted> {
  const answer = await desk.call("POST", "/desk/v1/tokens/issue", { agent: false, token: issuer.token, body: { scope, name: "Claude" } });
  return IssuedTokenSchema.parse(answer.body);
}

let pulls = 0;

/** Whether `adversary` is offered a submission of `agent` waiting for J6. */
async function offered(agent: Minted, adversary: Minted): Promise<boolean> {
  const lease = leaseId(next(desk.store as SqliteDeskStore, agent.handle));
  const sent = desk.store.submit({ handle: agent.handle, idempotencyKey: `own-${lease}`, request: { lease_id: lease, pr_url: `https://github.com/javiercervilla/relief/pull/${(pulls += 1)}`, head_sha: HEAD } });
  if ("error" in sent) throw new Error(sent.error);
  desk.store.recordJudgement(sent.submission.id, PASSED);
  desk.store.recordVerdict(sent.submission.id, GREEN);
  const answer = await desk.call("GET", "/desk/v1/adversarial/pending", { agent: false, token: adversary.token });
  const pending = (answer.body.pending ?? []) as Array<{ submission_id: string }>;
  return pending.some((p) => p.submission_id === sent.submission.id);
}

describe("an adversary of the same account as the agent", () => {
  it("is not offered its submissions, minted in «Tokens» or issued; another account's adversary is", async () => {
    for (const n of [1, 2, 3, 4]) desk.store.seed(unitFixture(n));
    const alice = await minted("user_01ALICE", "alice", "issuer");
    const checks = {
      webOwn: await offered(await minted("user_01ALICE", "alice", "agent"), await minted("user_01ALICE", "alice", "adversary")),
      webOther: await offered(await minted("user_01ALICE", "alice", "agent"), await minted("user_02BOB", "bob", "adversary")),
      issuedOwn: await offered(await issued(alice, "agent"), await issued(alice, "adversary")),
      issuedVsWeb: await offered(await issued(alice, "agent"), await minted("user_01ALICE", "alice", "adversary")),
    };
    expect(checks).toEqual({ webOwn: false, webOther: true, issuedOwn: false, issuedVsWeb: false });
  });
});
