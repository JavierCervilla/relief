/**
 * RELE-34: an empty or blank variable is an unset one. `docker compose` interpolates "" for a variable
 * it does not have; an empty RELEVO_HOST used to make the plain-HTTP desk listen on every interface.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { resolveConfig, setting } from "../../src/http/config.js";
import { runTokenCli } from "../../src/http/token-cli.js";

const BLANKS = [
  ["empty", ""],
  ["spaces", "   "],
  ["a tab and a newline", "\t\n"],
] as const;

function config(env: Record<string, string | undefined>) {
  const resolved = resolveConfig({ RELEVO_DB: "d.db", ...env }, "/j.md");
  if (!resolved.ok) throw new Error(resolved.error);
  return resolved.config;
}

describe("setting", () => {
  it("returns a value unless it is unset or blank, and never trims it", () => {
    expect(setting(undefined)).toBeUndefined();
    for (const [, blank] of BLANKS) expect(setting(blank)).toBeUndefined();
    expect(setting(" x ")).toBe(" x ");
  });
});

describe("relevo-desk configuration", () => {
  it.each(BLANKS)("RELEVO_HOST %s listens on 127.0.0.1, never on every interface", (_what, blank) => {
    expect(config({ RELEVO_HOST: blank }).host).toBe("127.0.0.1");
  });

  it.each(BLANKS)("RELEVO_PORT %s is port 8787, never 0", (_what, blank) => {
    expect(config({ RELEVO_PORT: blank }).port).toBe(8787);
  });

  it.each(BLANKS)("RELEVO_JOIN_PATH %s serves the default JOIN.md", (_what, blank) => {
    expect(config({ RELEVO_JOIN_PATH: blank }).joinPath).toBe("/j.md");
  });

  it.each(BLANKS)("RELEVO_DB %s is refused: the store has no default", (_what, blank) => {
    expect(resolveConfig({ RELEVO_DB: blank }, "/j.md")).toEqual({ ok: false, error: "RELEVO_DB must name the store file" });
  });

  it("unset takes the defaults and an explicit value wins", () => {
    expect(config({})).toEqual({ db: "d.db", port: 8787, host: "127.0.0.1", joinPath: "/j.md", login: null, github: null });
    expect(config({ RELEVO_HOST: "0.0.0.0", RELEVO_PORT: "0", RELEVO_JOIN_PATH: "/x.md" })).toEqual({
      db: "d.db",
      port: 0,
      host: "0.0.0.0",
      joinPath: "/x.md",
      login: null,
      github: null,
    });
  });
});

describe("RELEVO_GITHUB_TOKEN (RELE-22)", () => {
  const TOKEN = "github_pat_0123456789abcdefghij_ABCDEFGHIJ";

  it.each(BLANKS)("%s is no credential: the desk starts as without one", (_what, blank) => {
    expect(config({ RELEVO_GITHUB_TOKEN: blank }).github).toBeNull();
  });

  it("a token of GitHub's shape is the desk's credential", () => {
    expect(config({ RELEVO_GITHUB_TOKEN: TOKEN }).github).toEqual({ token: TOKEN });
    expect(config({ RELEVO_GITHUB_TOKEN: "ghs_0123456789abcdefghij" }).github).toEqual({ token: "ghs_0123456789abcdefghij" });
  });

  it.each([
    ["spaces around it", ` ${TOKEN} `],
    ["a newline in it", `${TOKEN}\nx`],
    ["too short", "ghp_123"],
    ["a character outside letters, digits and _", `${TOKEN}-`],
    ["too long", "a".repeat(256)],
  ])("%s does not start, and the error never echoes it", (_what, bad) => {
    const resolved = resolveConfig({ RELEVO_DB: "d.db", RELEVO_GITHUB_TOKEN: bad }, "/j.md");
    expect(resolved.ok).toBe(false);
    expect(resolved.ok ? "" : resolved.error).toBe("RELEVO_GITHUB_TOKEN must be a GitHub token: 20 to 255 letters, digits or _");
  });
});

describe("desk-token configuration", () => {
  let dir = "";
  const home = process.cwd();
  // Run inside the temp dir: under a mutant a blank path is a real file name, kept out of the repo.
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "desk-token-env-"));
    process.chdir(dir);
  });
  afterEach(() => {
    process.chdir(home);
    rmSync(dir, { recursive: true, force: true });
  });

  function code(env: Record<string, string>, argv: string[] = ["--scope", "reader"]): number {
    return runTokenCli(argv, { out: () => undefined, err: () => undefined, env });
  }

  it("a blank RELEVO_DB or --db is the usage error, never a token minted into a throwaway store", () => {
    for (const [, blank] of BLANKS) {
      expect(code({ RELEVO_DB: blank })).toBe(2);
      expect(code({}, ["--scope", "reader", "--db", blank])).toBe(2);
    }
  });

  it("unset is the usage error and an explicit RELEVO_DB is used", () => {
    expect(code({})).toBe(2);
    expect(code({ RELEVO_DB: join(dir, "e.db") })).toBe(0);
  });
});
