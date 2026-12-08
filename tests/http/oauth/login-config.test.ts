/** The person login settings (RELE-38): all of them or none, over HTTPS, and a well-formed people list. */

import { describe, expect, it } from "vitest";

import { resolveConfig } from "../../../src/http/config.js";

const LOGIN = {
  RELEVO_OAUTH_ISSUER: "https://auth.example.test/",
  RELEVO_RESOURCE_URL: "https://desk.example.test",
  RELEVO_WEB_ORIGIN: "https://relevo.example.test",
};

const resolve = (env: Record<string, string | undefined>) => resolveConfig({ RELEVO_DB: "d.db", ...env }, "/j.md");
const error = (env: Record<string, string | undefined>) => {
  const result = resolve(env);
  return result.ok ? "started" : result.error;
};

describe("person login configuration", () => {
  it("is off with none of its variables, or with all of them blank", () => {
    expect(resolve({})).toMatchObject({ ok: true, config: { login: null } });
    const blank = { RELEVO_OAUTH_ISSUER: "", RELEVO_RESOURCE_URL: " ", RELEVO_WEB_ORIGIN: "\t", RELEVO_PEOPLE: "" };
    expect(resolve(blank)).toMatchObject({ ok: true, config: { login: null } });
  });

  it("takes the three together, with the default JWKS URL and the people list", () => {
    const result = resolve({ ...LOGIN, RELEVO_PEOPLE: "user_01A=Alice, user_01B=bob" });
    expect(result).toEqual({
      ok: true,
      config: expect.objectContaining({
        login: {
          issuer: "https://auth.example.test/",
          resource: "https://desk.example.test",
          webOrigin: "https://relevo.example.test",
          jwksUrl: "https://auth.example.test/oauth2/jwks",
          people: new Map([
            ["user_01A", "alice"],
            ["user_01B", "bob"],
          ]),
        },
      }),
    });
    const custom = resolve({ ...LOGIN, RELEVO_OAUTH_JWKS_URL: "https://keys.example.test/jwks" });
    expect(custom).toMatchObject({ ok: true, config: { login: { jwksUrl: "https://keys.example.test/jwks", people: new Map() } } });
  });

  it("refuses one of the three without the others, and the extras without them", () => {
    for (const name of Object.keys(LOGIN)) {
      expect(error({ ...LOGIN, [name]: undefined })).toMatch(/go together/);
      expect(error({ ...LOGIN, [name]: "  " })).toMatch(/go together/);
    }
    expect(error({ RELEVO_OAUTH_ISSUER: LOGIN.RELEVO_OAUTH_ISSUER })).toMatch(/go together/);
    expect(error({ RELEVO_PEOPLE: "user_01A=alice" })).toMatch(/go together/);
    expect(error({ RELEVO_OAUTH_JWKS_URL: "https://keys.example.test/jwks" })).toMatch(/go together/);
  });

  it("takes the web's public client id (RELE-41) only with the login, trimmed", () => {
    const result = resolve({ ...LOGIN, RELEVO_OAUTH_CLIENT_ID: " client_01WEB " });
    expect(result).toMatchObject({ ok: true, config: { login: { clientId: "client_01WEB" } } });
    expect(resolve(LOGIN)).toMatchObject({ ok: true, config: { login: expect.not.objectContaining({ clientId: expect.anything() }) } });
    expect(resolve({ ...LOGIN, RELEVO_OAUTH_CLIENT_ID: " " })).toMatchObject({ ok: true });
    expect(error({ RELEVO_OAUTH_CLIENT_ID: "client_01WEB" })).toMatch(/go together/);
  });

  it("refuses plain HTTP outside this machine, and allows it for localhost", () => {
    expect(error({ ...LOGIN, RELEVO_OAUTH_ISSUER: "http://auth.example.test" })).toMatch(/issuer must be an https URL/);
    expect(error({ ...LOGIN, RELEVO_RESOURCE_URL: "http://desk.example.test" })).toMatch(/resource must be an https URL/);
    expect(error({ ...LOGIN, RELEVO_OAUTH_JWKS_URL: "http://keys.example.test" })).toMatch(/jwksUrl must be an https URL/);
    expect(error({ ...LOGIN, RELEVO_WEB_ORIGIN: "http://relevo.example.test" })).toMatch(/RELEVO_WEB_ORIGIN/);
    expect(error({ ...LOGIN, RELEVO_OAUTH_ISSUER: "not a url" })).toMatch(/issuer/);
    expect(error({ ...LOGIN, RELEVO_OAUTH_ISSUER: "ftp://auth.example.test" })).toMatch(/issuer/);
    const local = {
      RELEVO_OAUTH_ISSUER: "http://127.0.0.1:9999",
      RELEVO_RESOURCE_URL: "http://localhost:8787",
      RELEVO_WEB_ORIGIN: "http://localhost:3000",
    };
    expect(resolve(local)).toMatchObject({ ok: true, config: { login: { jwksUrl: "http://127.0.0.1:9999/oauth2/jwks" } } });
  });

  it("refuses a web origin with a path", () => {
    expect(error({ ...LOGIN, RELEVO_WEB_ORIGIN: "https://relevo.example.test/app" })).toMatch(/no path/);
    expect(resolve({ ...LOGIN, RELEVO_WEB_ORIGIN: "https://relevo.example.test/" })).toMatchObject({
      ok: true,
      config: { login: { webOrigin: "https://relevo.example.test" } },
    });
  });

  it("refuses a malformed people list as a whole", () => {
    for (const people of ["user_01A", "=alice", "user_01A=", "user_01A=not a login", "user_01A=alice,", "user 01A=alice", "a=-x"]) {
      expect(error({ ...LOGIN, RELEVO_PEOPLE: people })).toMatch(/RELEVO_PEOPLE: .* is not <sub>=<handle>/);
    }
    expect(error({ ...LOGIN, RELEVO_PEOPLE: "user_01A=alice,user_01A=bob" })).toMatch(/listed twice/);
  });
});
