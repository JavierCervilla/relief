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
    expect(store.authenticate(`${agent.slice(0, -1)}A`)).toBeNull();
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
  it("lists scope, handle and date with only a short hash prefix, and revokes a token for good", () => {
    const db = join(dir, "desk.db");
    const token = cli(["--scope", "agent", "--handle", "alice", "--db", db]).out.trim();
    const listed = cli(["--list", "--db", db]);
    expect(listed.code).toBe(0);
    const [prefix, scope, handle] = listed.out.trim().split(/\s+/);
    expect({ prefix, scope, handle }).toEqual({ prefix: hashToken(token).slice(0, 8), scope: "agent", handle: "alice" });
    expect(listed.out).not.toContain(token);
    expect(listed.out).not.toContain(hashToken(token).slice(0, 9));
    expect(cli(["--revoke", token, "--db", db])).toMatchObject({ code: 0, out: "revoked\n" });
    const store = new SqliteTokenStore({ path: db, clock: () => new Date() });
    expect(store.authenticate(token)).toBeNull();
    store.close();
    expect(cli(["--revoke", token, "--db", db]).code).toBe(1);
    expect(cli(["--list", "--revoke", token, "--db", db]).code).toBe(2);
  });
});
