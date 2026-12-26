/**
 * Red test of a Relevo desk unit, from the adversarial round 5 on RELE-38 (A10): with a `--db` that
 * is not there (a typo, a relative path from another folder), `--revoke-sessions` creates the file,
 * records the revocation in it and exits 0. The desk never reads it, and the person keeps their session.
 */

import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SqliteSessionStore } from "../../src/desk/store/session-store.js";
import { runTokenCli } from "../../src/http/token-cli.js";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "relevo-missing-store-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function cli(argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = runTokenCli(argv, { out: (t) => out.push(t), err: (t) => err.push(t), env: {} });
  return { code, out: out.join(""), said: err.length > 0 };
}

describe("A10 · --revoke-sessions on a store file", () => {
  it("that does not exist fails, says so and creates nothing", () => {
    const elsewhere = join(dir, "typo.db");
    const answer = cli(["--revoke-sessions", "alice", "--db", elsewhere]);
    expect({ failed: answer.code !== 0, said: answer.said, created: existsSync(elsewhere) }).toEqual({
      failed: true,
      said: true,
      created: false,
    });
  });

  it("that exists records the revocation and exits 0, with nobody logged in too", () => {
    const db = join(dir, "desk.db");
    new SqliteSessionStore({ path: db, clock: () => new Date() }).close();
    expect(cli(["--revoke-sessions", "alice", "--db", db])).toEqual({ code: 0, out: "revoked 0\n", said: false });
  });
});
