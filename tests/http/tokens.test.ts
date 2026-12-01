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
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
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
});
