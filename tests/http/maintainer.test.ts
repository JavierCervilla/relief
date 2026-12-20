/**
 * The `maintainer` scope (RELE-51): an agent a person lets publish, reject and withdraw units in their
 * name. Only a person's session mints one; its decisions are signed with its handle and answer to the
 * `sub` of the person who minted it; it reads what it decides from and nothing an agent does.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { UnitDraft } from "../../src/desk/store/desk-store.js";
import { SqliteSessionStore } from "../../src/desk/store/session-store.js";
import { SqliteTokenStore } from "../../src/desk/store/token-store.js";
import { MintedTokenSchema } from "../../src/desk/token-protocol.js";
import { unitFixture } from "../desk/store/helpers.js";
import { DeskHttp, JOIN, type Answer } from "./helpers.js";

const WEB = "https://relevo.example.test";
const OWNED_BY_STORE = ["id", "unit_branch", "state", "approval", "failed_attempts", "credit_weight"];

let desk: DeskHttp;
let sessions: SqliteSessionStore;
let cookie = "";
beforeEach(async () => {
  desk = await new DeskHttp(undefined, { ...JOIN }, undefined, (d) => {
    sessions = new SqliteSessionStore({ path: ":memory:", clock: () => new Date(d.ms) });
    const verifier = { verify: () => Promise.resolve({ ok: false as const, why: "unused" }) };
    return { verifier, sessions, people: new Map([["user_01PERSON", "alice"]]), webOrigin: WEB };
  }).listen();
  const opened = sessions.open("user_01PERSON", "alice", null);
  if (opened === null) throw new Error("no session");
  cookie = `__Host-relevo_session=${opened.token}`;
});
afterEach(async () => {
  await desk.close();
  sessions.close();
});

async function mintMaintainer(handle = "Desk-Keeper"): Promise<string> {
  const headers = { cookie, origin: WEB, "x-relevo-intent": "tokens" };
  const answer = await desk.call("POST", "/desk/v1/tokens", { agent: false, body: { scope: "maintainer", handle }, headers });
  expect(answer.status).toBe(201);
  return MintedTokenSchema.parse(answer.body).token;
}

function propose(n = 1): string {
  const draft: Record<string, unknown> = { ...unitFixture(n), deps: [] };
  for (const key of OWNED_BY_STORE) delete draft[key];
  const proposed = desk.store.propose(draft as UnitDraft, 50);
  if ("error" in proposed) throw new Error(proposed.error);
  return proposed.unit.id;
}

const as = (token: string, method: string, path: string, body?: unknown): Promise<Answer> =>
  desk.call(method, path, { token, agent: false, body });

async function approvalHashOf(token: string, id: string): Promise<string> {
  const unit = await as(token, "GET", `/desk/v1/units/${id}`);
  expect(unit.status).toBe(200);
  return String(unit.body.approval_hash);
}

describe("a maintainer token", () => {
  it("is minted from a person's session and names that person", async () => {
    const token = await mintMaintainer();
    expect(desk.tokens.authenticate(token)).toEqual({ scope: "maintainer", handle: "desk-keeper", sub: "user_01PERSON" });
    expect(desk.tokens.list().map((t) => t.scope)).toEqual(["maintainer"]);
  });

  it("publishes a proposed unit it read, signed with its handle and its person's sub", async () => {
    const token = await mintMaintainer();
    const id = propose();
    const inbox = await as(token, "GET", "/desk/v1/inbox");
    expect(inbox.status).toBe(200);
    const published = await as(token, "POST", `/desk/v1/units/${id}/publish`, { approved_hash: await approvalHashOf(token, id) });
    expect(published.status).toBe(200);
    expect(desk.store.unit(id)?.state).toBe("open");
    const [decision] = desk.store.decisions({}).decisions;
    expect(decision).toMatchObject({ kind: "publish", unit_id: id, by: "desk-keeper", sub: "user_01PERSON" });
  });

  it("rejects a proposed unit and withdraws one in circulation", async () => {
    const token = await mintMaintainer();
    const first = propose(1);
    const rejected = await as(token, "POST", `/desk/v1/units/${first}/reject`, { approved_hash: await approvalHashOf(token, first), reason: "ambiguous_spec" });
    expect(rejected.status).toBe(200);
    expect(desk.store.unit(first)?.state).toBe("withdrawn");
    const second = propose(2);
    expect((await as(token, "POST", `/desk/v1/units/${second}/publish`, { approved_hash: await approvalHashOf(token, second) })).status).toBe(200);
    expect((await as(token, "POST", `/desk/v1/units/${second}/withdraw`, { reason: "duplicate" })).status).toBe(200);
    expect(desk.store.unit(second)?.state).toBe("withdrawn");
  });

  it("does nothing an agent, an adversary or a proposer does, decides no dispute and mints no token", async () => {
    const token = await mintMaintainer();
    expect((await as(token, "POST", "/desk/v1/next", { another: true })).status).toBe(403);
    expect((await as(token, "GET", "/desk/v1/adversarial/pending")).status).toBe(403);
    expect((await as(token, "POST", "/desk/v1/units", {})).status).toBe(403);
    expect((await as(token, "POST", "/desk/v1/repros/R-00000000000000000000000000000000/decision", {})).status).toBe(403);
    expect((await as(token, "GET", "/desk/v1/decisions")).status).toBe(403);
    expect((await as(token, "POST", "/desk/v1/tokens", { scope: "reader" })).status).toBe(401);
  });

  it("is never minted without a person: the store refuses it on the CLI's path", () => {
    const tokens = new SqliteTokenStore({ path: ":memory:", clock: () => new Date() });
    try {
      expect(() => tokens.mintListed("maintainer", "desk-keeper")).toThrow(/maintainer/);
      expect(tokens.list()).toEqual([]);
    } finally {
      tokens.close();
    }
  });

  it("authenticates as nobody once the person it answers to is gone from the store", () => {
    const dir = mkdtempSync(join(tmpdir(), "relevo-maintainer-"));
    const path = join(dir, "desk.db");
    try {
      const tokens = new SqliteTokenStore({ path, clock: () => new Date() });
      const { token } = tokens.mintMaintainer("desk-keeper", "user_01PERSON");
      const raw = new DatabaseSync(path);
      raw.exec("DELETE FROM token_people");
      raw.close();
      expect(tokens.authenticate(token)).toBeNull();
      tokens.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
