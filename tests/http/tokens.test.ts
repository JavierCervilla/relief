/** Desk tokens (RELE-9): minted once, kept only as a hash, and the CLI that mints them. */

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { hashToken, SqliteTokenStore } from "../../src/desk/store/token-store.js";
import { runTokenCli } from "../../src/http/token-cli.js";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "desk-token-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function cli(argv: string[], env: Record<string, string> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = runTokenCli(argv, { out: (t) => out.push(t), err: (t) => err.push(t), env });
  return { code, out: out.join(""), err: err.join("") };
}

describe("desk-token", () => {
  it("prints the token once and stores only its sha256", () => {
    const db = join(dir, "desk.db");
    const run = cli(["--scope", "agent", "--handle", "Alice", "--db", db]);
    expect(run.code).toBe(0);
    const token = run.out.trim();
    expect(token).toMatch(/^rlv_[A-Za-z0-9_-]{43}$/);
    expect(run.out).toBe(`${token}\n`);
    const conn = new DatabaseSync(db);
    const rows = conn.prepare("SELECT * FROM tokens").all();
    conn.close();
    expect(rows).toEqual([{ hash: hashToken(token), scope: "agent", handle: "alice", created_at: expect.any(Number) }]);
    for (const file of [db, `${db}-wal`]) {
      expect(readFileSync(file, { flag: "a+" }).includes(token)).toBe(false);
    }
  });

  it("refuses an agent token without a handle, a handle on another scope, and no store", () => {
    expect(cli(["--scope", "agent", "--db", join(dir, "a.db")]).code).toBe(1);
    expect(cli(["--scope", "reader", "--handle", "alice", "--db", join(dir, "a.db")]).code).toBe(1);
    expect(cli(["--scope", "reader"]).code).toBe(2);
    expect(cli(["--scope", "root", "--db", join(dir, "a.db")]).code).toBe(2);
    expect(cli(["--scope", "reader"], { RELEVO_DB: join(dir, "b.db") }).code).toBe(0);
  });
});

describe("token store", () => {
  it("authenticates its own tokens only, with the scope and lower-case handle they were minted for", () => {
    const store = new SqliteTokenStore({ path: ":memory:", clock: () => new Date() });
    const agent = store.mint("agent", "Bob");
    const reader = store.mint("reader");
    expect(store.authenticate(agent)).toEqual({ scope: "agent", handle: "bob" });
    expect(store.authenticate(reader)).toEqual({ scope: "reader", handle: null });
    expect(store.authenticate(hashToken(agent))).toBeNull();
    expect(store.authenticate(`${agent.slice(0, -1)}${agent.endsWith("A") ? "B" : "A"}`)).toBeNull();
    expect(store.authenticate("short")).toBeNull();
    store.close();
  });

  it("refuses a token without the rlv_ prefix, even one whose hash is in the table", () => {
    const path = join(dir, "legacy.db");
    const store = new SqliteTokenStore({ path, clock: () => new Date() });
    const legacy = "x".repeat(43);
    const raw = new DatabaseSync(path);
    raw.prepare("INSERT INTO tokens (hash, scope, handle, created_at) VALUES (?, 'reader', NULL, 0)").run(hashToken(legacy));
    raw.close();
    expect(store.authenticate(legacy)).toBeNull();
    store.close();
  });
});

describe("desk-token --list and --revoke", () => {
  it("lists scope, handle and date with only a short hash prefix, and revokes by that prefix", () => {
    // The upper-case --revoke below only tells the two cases apart if the prefix has a letter:
    // an all-digit prefix (about 2 % of tokens) let mutation RH80 survive by chance (RELE-61).
    let db = "";
    let token = "";
    // A failed mint stops the test at once: it used to leave `token` empty and loop for ever, out
    // of reach of the timeout (RELE-65, CodeRabbit on #45). 50 all-digit prefixes: about 1e-82.
    for (let n = 0; token === "" || !/[a-f]/.test(hashToken(token).slice(0, 8)); n += 1) {
      if (n === 50) throw new Error("50 tokens without an a-f letter in the hash prefix");
      db = join(dir, `desk-${n}.db`);
      const minted = cli(["--scope", "agent", "--handle", "alice", "--db", db]);
      if (minted.code !== 0) throw new Error(`desk-token exited ${String(minted.code)}: ${minted.err}`);
      token = minted.out.trim();
    }
    const listed = cli(["--list", "--db", db]);
    expect(listed.code).toBe(0);
    const [prefix, scope, handle] = listed.out.trim().split(/\s+/);
    expect({ prefix, scope, handle }).toEqual({ prefix: hashToken(token).slice(0, 8), scope: "agent", handle: "alice" });
    expect(listed.out).not.toContain(token);
    expect(listed.out).not.toContain(hashToken(token).slice(0, 9));
    expect(cli(["--revoke", token, "--db", db]).code).toBe(2);
    expect(cli(["--revoke", hashToken(token).slice(0, 7), "--db", db]).code).toBe(2);
    expect(cli(["--revoke", (prefix ?? "").toUpperCase(), "--db", db])).toMatchObject({ code: 0, out: "revoked\n" });
    const store = new SqliteTokenStore({ path: db, clock: () => new Date() });
    expect(store.authenticate(token)).toBeNull();
    store.close();
    expect(cli(["--revoke", prefix ?? "", "--db", db]).code).toBe(2);
    expect(cli(["--list", "--revoke", prefix ?? "", "--db", db]).code).toBe(2);
  });

  it("a prefix shared by two tokens revokes neither", () => {
    const path = join(dir, "shared.db");
    const store = new SqliteTokenStore({ path, clock: () => new Date() });
    const raw = new DatabaseSync(path);
    const insert = raw.prepare("INSERT INTO tokens (hash, scope, handle, created_at) VALUES (?, 'reader', NULL, 0)");
    insert.run(`abcdef01${"0".repeat(56)}`);
    insert.run(`abcdef01${"1".repeat(56)}`);
    raw.close();
    expect(store.revokeByHashPrefix("abcdef01")).toBe("ambiguous");
    expect(store.list()).toHaveLength(2);
    expect(store.revokeByHashPrefix(`abcdef01${"1".repeat(56)}`)).toBe("revoked");
    expect(store.list()).toHaveLength(1);
    store.close();
  });

  it("--revoke-handle removes the adversary tokens of that login too", () => {
    const db = join(dir, "desk.db");
    const adversary = cli(["--scope", "adversary", "--handle", "Eve", "--db", db]).out.trim();
    const reader = cli(["--scope", "reader", "--db", db]).out.trim();
    expect(cli(["--revoke-handle", "eve", "--db", db])).toMatchObject({ code: 0, out: "revoked 1\n" });
    const store = new SqliteTokenStore({ path: db, clock: () => new Date() });
    expect(store.authenticate(adversary)).toBeNull();
    expect(store.authenticate(reader)).toEqual({ scope: "reader", handle: null });
    store.close();
  });

  it("--revoke-handle removes every agent token of that login, whatever its case", () => {
    const db = join(dir, "desk.db");
    const first = cli(["--scope", "agent", "--handle", "alice", "--db", db]).out.trim();
    const second = cli(["--scope", "agent", "--handle", "Alice", "--db", db]).out.trim();
    const bob = cli(["--scope", "agent", "--handle", "bob", "--db", db]).out.trim();
    expect(cli(["--revoke-handle", "ALICE", "--db", db])).toMatchObject({ code: 0, out: "revoked 2\n" });
    const store = new SqliteTokenStore({ path: db, clock: () => new Date() });
    expect([first, second].map((t) => store.authenticate(t))).toEqual([null, null]);
    expect(store.authenticate(bob)).toEqual({ scope: "agent", handle: "bob" });
    store.close();
    expect(cli(["--revoke-handle", "alice", "--db", db]).code).toBe(1);
    expect(cli(["--revoke-handle", "not a login!", "--db", db])).toMatchObject({
      code: 2,
      err: "desk-token: not a handle\n",
    });
  });
});

describe("proposer tokens (RELE-52)", () => {
  it("desk-token mints a proposer with the lower-cased name of the agent that proposes", () => {
    const db = join(dir, "desk.db");
    const run = cli(["--scope", "proposer", "--handle", "Arch-Bot", "--db", db]);
    expect(run.code).toBe(0);
    const store = new SqliteTokenStore({ path: db, clock: () => new Date() });
    expect(store.authenticate(run.out.trim())).toEqual({ scope: "proposer", handle: "arch-bot" });
    store.close();
    expect(cli(["--list", "--db", db]).out).toMatch(/^[0-9a-f]{8} {2}proposer {2}arch-bot /);
  });

  it("refuses a proposer without a name, and a name that is not a handle", () => {
    const db = join(dir, "desk.db");
    expect(cli(["--scope", "proposer", "--db", db]).code).toBe(1);
    expect(cli(["--scope", "proposer", "--handle", "not a name!", "--db", db]).code).toBe(1);
  });

  it("the usage names every handle as a Relevo name, never a login (RELE-54: one GitHub account for all)", () => {
    const usage = cli(["--scope"]).err;
    expect(usage).toContain("--scope agent|adversary --handle <agent-name>");
    expect(usage).toContain("--revoke-handle <agent-name>");
    expect(usage).not.toMatch(/login/i);
  });

  it("the usage names the proposer scope, never as a GitHub login", () => {
    const usage = cli(["--scope"]).err;
    expect(usage).toContain("--scope proposer --handle <agent-name>");
    expect(cli([]).err).toBe(usage);
  });

  it("a proposer is revoked alone: by its hash prefix, and --revoke-handle leaves it", () => {
    const db = join(dir, "desk.db");
    const proposer = cli(["--scope", "proposer", "--handle", "alice", "--db", db]).out.trim();
    const agent = cli(["--scope", "agent", "--handle", "alice", "--db", db]).out.trim();
    expect(cli(["--revoke-handle", "alice", "--db", db]).out).toBe("revoked 1\n");
    const store = new SqliteTokenStore({ path: db, clock: () => new Date() });
    expect(store.authenticate(proposer)).toEqual({ scope: "proposer", handle: "alice" });
    expect(store.authenticate(agent)).toBeNull();
    expect(store.revokeByHashPrefix(hashToken(proposer).slice(0, 8))).toBe("revoked");
    expect(store.authenticate(proposer)).toBeNull();
    store.close();
  });

  it("the table refuses a proposer row without a handle", () => {
    const path = join(dir, "check.db");
    new SqliteTokenStore({ path, clock: () => new Date() }).close();
    const raw = new DatabaseSync(path);
    const insert = "INSERT INTO tokens (hash, scope, handle, created_at) VALUES (?, 'proposer', NULL, 0)";
    expect(() => raw.prepare(insert).run("a".repeat(64))).toThrow(/CHECK/);
    raw.close();
  });
});
