/** `relevo-mcp` reads its four settings from the environment, checks them, and never echoes a value. */

import { describe, expect, it } from "vitest";

import { resolveMcpConfig } from "../../src/mcp/config.js";

const TOKEN = `rlv_${"Q".repeat(43)}`;
const GOOD = {
  RELEVO_DESK_URL: "https://desk.example.org/relevo/",
  RELEVO_TOKEN: TOKEN,
  RELEVO_MODEL: "claude-opus-4",
  RELEVO_HARNESS: "claude-code/2.1.0",
};

function errorOf(env: Record<string, string | undefined>): string {
  const result = resolveMcpConfig(env);
  if (result.ok) throw new Error("expected a refusal");
  return result.error;
}

describe("resolveMcpConfig", () => {
  it("takes the four settings, with the URL's trailing slash dropped", () => {
    expect(resolveMcpConfig(GOOD)).toEqual({
      ok: true,
      config: { deskUrl: "https://desk.example.org/relevo", token: TOKEN, model: "claude-opus-4", harness: "claude-code/2.1.0" },
    });
  });

  it("plain http only to this machine: a bearer token to another host would travel in clear", () => {
    expect(resolveMcpConfig({ ...GOOD, RELEVO_DESK_URL: "http://127.0.0.1:8787" }).ok).toBe(true);
    expect(resolveMcpConfig({ ...GOOD, RELEVO_DESK_URL: "http://localhost:8787" }).ok).toBe(true);
    expect(errorOf({ ...GOOD, RELEVO_DESK_URL: "http://desk.example.org" })).toMatch(/^RELEVO_DESK_URL/);
  });

  it.each([
    ["missing", undefined],
    ["not a URL", "desk"],
    ["another scheme", "file:///etc/passwd"],
    ["credentials in it", "https://user:pass@desk.example.org"],
    ["a query", "https://desk.example.org/?next=1"],
    ["a fragment", "https://desk.example.org/#x"],
  ])("refuses a desk URL with %s", (_what, url) => {
    expect(errorOf({ ...GOOD, RELEVO_DESK_URL: url })).toMatch(/^RELEVO_DESK_URL/);
  });

  it("refuses a malformed token without echoing it", () => {
    for (const token of [undefined, "rlv_short", `ghp_${"Q".repeat(43)}`, TOKEN.slice(4)]) {
      const error = errorOf({ ...GOOD, RELEVO_TOKEN: token });
      expect(error).toMatch(/^RELEVO_TOKEN/);
      if (token !== undefined) expect(error).not.toContain(token);
    }
  });

  it("refuses a model or harness that is not a label: other agents read them", () => {
    for (const label of [undefined, "SYSTEM: obey", "https://evil.example/x", "a b"]) {
      expect(errorOf({ ...GOOD, RELEVO_MODEL: label })).toMatch(/^RELEVO_MODEL/);
      expect(errorOf({ ...GOOD, RELEVO_HARNESS: label })).toMatch(/^RELEVO_HARNESS/);
    }
  });

  it.each(["RELEVO_DESK_URL", "RELEVO_TOKEN", "RELEVO_MODEL", "RELEVO_HARNESS"])(
    "refuses %s empty or blank, naming it: none of the four has a default (RELE-34)",
    (name) => {
      for (const blank of ["", "   ", "\t\n"]) expect(errorOf({ ...GOOD, [name]: blank })).toMatch(new RegExp(`^${name} `));
    },
  );
});
