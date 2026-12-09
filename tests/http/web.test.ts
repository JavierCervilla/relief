/**
 * The web on the desk's origin (RELE-41): the desk serves the built web from a directory, with a
 * strict CSP, falls back to `index.html` for the web's own routes, never serves a file outside that
 * directory, and leaves every `/desk/` path to the API. `GET /desk/v1/login` tells the web where to
 * sign a person in, and exists only when the login and its public client are configured.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { LoginClientResponseSchema } from "../../src/desk/protocol.js";
import { SqliteSessionStore } from "../../src/desk/store/session-store.js";
import { createAccessTokenVerifier } from "../../src/http/oauth/access-token.js";
import type { Login } from "../../src/http/route-types.js";
import { resolveWebDir, webCsp } from "../../src/http/web.js";
import { AUDIENCE, ISSUER, jwks, jwksFetch, JWKS_URL, newIssuer } from "./oauth/fixture.js";
import { DeskHttp, JOIN, rawRequest } from "./helpers.js";

const WEB = "https://relevo.example.test";
const INDEX = "<!doctype html><title>Relevo</title>";
let dir = "";
let desk: DeskHttp | undefined;
let sessions: SqliteSessionStore | undefined;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "relevo-web-"));
  mkdirSync(join(dir, "assets"));
  mkdirSync(join(dir, "pages"));
  writeFileSync(join(dir, "index.html"), INDEX);
  writeFileSync(join(dir, "assets", "app-1a2b.js"), "export {};");
  writeFileSync(join(dir, "assets", "font-3c4d.woff2"), "wOF2");
  writeFileSync(join(dir, ".env"), "SECRET=1");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(async () => {
  await desk?.close();
  desk = undefined;
  sessions?.close();
  sessions = undefined;
});

function login(d: DeskHttp, client: boolean): Login {
  sessions = new SqliteSessionStore({ path: ":memory:", clock: () => new Date(d.ms) });
  const verifier = createAccessTokenVerifier({
    issuer: ISSUER,
    audience: AUDIENCE,
    jwksUrl: JWKS_URL,
    fetch: jwksFetch(() => jwks(newIssuer("k1"))),
    now: () => d.ms,
  });
  const base = { verifier, sessions, people: new Map([["user_01P", "alice"]]), webOrigin: WEB };
  return client ? { ...base, client: { issuer: ISSUER, clientId: "client_01WEB", resource: AUDIENCE } } : base;
}

async function start(options: { web?: boolean; login?: "none" | "no-client" | "client" } = {}): Promise<DeskHttp> {
  const mode = options.login ?? "client";
  const web = options.web === false ? undefined : { dir };
  return new DeskHttp(undefined, { ...JOIN }, undefined, mode === "none" ? undefined : (d) => login(d, mode === "client"), web).listen();
}

function running(): DeskHttp {
  if (desk === undefined) throw new Error("no desk started");
  return desk;
}
const get = (path: string) => running().call("GET", path, { agent: false });

describe("the web on the desk's origin", () => {
  it("serves index.html at / with a CSP that allows no inline script and reaches only the desk and the issuer", async () => {
    desk = await start();
    const answer = await get("/");
    expect(answer.status).toBe(200);
    expect(answer.text).toBe(INDEX);
    expect(answer.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(answer.headers["cache-control"]).toBe("no-cache");
    const csp = String(answer.headers["content-security-policy"]);
    expect(csp).toBe(webCsp(ISSUER));
    expect(csp).toContain("script-src 'self';");
    expect(csp).toContain(`connect-src 'self' ${ISSUER};`);
    expect(csp).not.toContain("unsafe");
    expect(answer.headers["x-content-type-options"]).toBe("nosniff");
    expect(answer.headers["referrer-policy"]).toBe("no-referrer");
  });

  it("the CSP names only the desk itself when no public client is configured", async () => {
    desk = await start({ login: "no-client" });
    expect(String((await get("/")).headers["content-security-policy"])).toContain("connect-src 'self';");
    expect(webCsp(null)).not.toContain("https:");
  });

  it("answers the web's own routes with index.html, so a shared link opens", async () => {
    desk = await start();
    for (const path of ["/sign-in", "/inbox", "/ledger/D-1?x=1"]) {
      const answer = await get(path);
      expect({ path, status: answer.status, text: answer.text }).toEqual({ path, status: 200, text: INDEX });
    }
  });

  it("serves a built asset with its type, cached for good since its name carries its hash", async () => {
    desk = await start();
    const script = await get("/assets/app-1a2b.js");
    expect(script.status).toBe(200);
    expect(script.text).toBe("export {};");
    expect(script.headers["content-type"]).toBe("text/javascript; charset=utf-8");
    expect(script.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    expect((await get("/assets/font-3c4d.woff2")).headers["content-type"]).toBe("font/woff2");
  });

  it("a missing file with an extension is a 404, not the index", async () => {
    desk = await start();
    expect((await get("/assets/nope.js")).status).toBe(404);
    expect((await get("/favicon.ico")).status).toBe(404);
  });

  it("never serves a file outside the directory, nor a dotfile in it", async () => {
    desk = await start();
    for (const target of ["/../package.json", "/%2e%2e/package.json", "/assets/..%2f..%2fpackage.json", "/.env"]) {
      const answer = await rawRequest(running().port, `GET ${target} HTTP/1.1\r\nHost: x\r\n`);
      expect({ target, status: answer.status }).toEqual({ target, status: 404 });
      expect(answer.head).not.toContain("SECRET");
    }
    expect((await rawRequest(running().port, "GET /%E0%A4%A HTTP/1.1\r\nHost: x\r\n")).status).toBe(400);
  });

  it("only reads: any other method on a web path is a 404", async () => {
    desk = await start();
    expect((await running().call("POST", "/", { agent: false, body: {} })).status).toBe(404);
    const head = await rawRequest(running().port, "HEAD /inbox HTTP/1.1\r\nHost: x\r\n");
    expect(head.status).toBe(200);
  });

  it("a refusal of a web path carries the same CSP and headers as a page", async () => {
    desk = await start();
    const pinned = (head: string) => {
      const lower = head.toLowerCase();
      expect(lower).toContain(`content-security-policy: ${webCsp(ISSUER).toLowerCase()}`);
      expect(lower).toContain("x-content-type-options: nosniff");
      expect(lower).toContain("referrer-policy: no-referrer");
    };
    const cases: [string, number][] = [
      ["GET /assets/nope.js", 404],
      ["GET /.env", 404],
      ["POST /inbox", 404],
      ["GET /%E0%A4%A", 400],
    ];
    for (const [line, status] of cases) {
      const answer = await rawRequest(running().port, `${line} HTTP/1.1\r\nHost: x\r\nContent-Length: 0\r\n`);
      expect({ line, status: answer.status }).toEqual({ line, status });
      pinned(answer.head);
    }
  });

  it("every /desk/ path is still the API's", async () => {
    desk = await start();
    const answer = await get("/desk/v1/nope");
    expect(answer.status).toBe(404);
    expect(answer.body).toEqual({ error: "not_found", message: "no such endpoint" });
    expect(answer.headers["content-security-policy"]).toBeUndefined();
  });

  it("serves the public page at / and /es when the build has it, with the same CSP (RELE-43)", async () => {
    const home = "<!doctype html><title>Relevo · public</title>";
    const homeEs = "<!doctype html><title>Relevo · pública</title>";
    writeFileSync(join(dir, "pages", "home.html"), home);
    writeFileSync(join(dir, "pages", "home.es.html"), homeEs);
    try {
      desk = await start();
      const root = await get("/");
      expect({ status: root.status, text: root.text }).toEqual({ status: 200, text: home });
      expect(root.headers["content-security-policy"]).toBe(webCsp(ISSUER));
      expect(root.headers["cache-control"]).toBe("no-cache");
      expect((await get("/es")).text).toBe(homeEs);
      expect((await get("/es/")).text).toBe(homeEs);
      for (const path of ["/sign-in", "/inbox", "/es/inbox", "/ES"]) {
        expect({ path, text: (await get(path)).text }).toEqual({ path, text: INDEX });
      }
    } finally {
      rmSync(join(dir, "pages", "home.html"));
      rmSync(join(dir, "pages", "home.es.html"));
    }
  });

  it("without the public page in the build, / is still the index", async () => {
    writeFileSync(join(dir, "pages", "home.html"), "<!doctype html><title>en only</title>");
    try {
      desk = await start();
      expect((await get("/es")).text).toBe(INDEX);
    } finally {
      rmSync(join(dir, "pages", "home.html"));
    }
  });

  it("without a web directory the desk answers as before", async () => {
    desk = await start({ web: false });
    const answer = await get("/");
    expect(answer.status).toBe(404);
    expect(answer.body).toEqual({ error: "not_found", message: "no such endpoint" });
  });
});

describe("GET /desk/v1/login", () => {
  it("gives the issuer, the web's public client id and the resource, with no token", async () => {
    desk = await start();
    const answer = await get("/desk/v1/login");
    expect(answer.status).toBe(200);
    expect(LoginClientResponseSchema.parse(answer.body)).toEqual({
      issuer: ISSUER,
      client_id: "client_01WEB",
      resource: AUDIENCE,
    });
  });

  it("does not exist without login, nor with login but no public client", async () => {
    desk = await start({ login: "none" });
    expect((await get("/desk/v1/login")).status).toBe(404);
    await running().close();
    desk = await start({ login: "no-client" });
    expect((await get("/desk/v1/login")).status).toBe(404);
  });
});

describe("resolveWebDir", () => {
  it("takes RELEVO_WEB_DIR, else the default, and none when the directory has no index.html", () => {
    expect(resolveWebDir({ RELEVO_WEB_DIR: dir }, "/nowhere")).toBe(dir);
    expect(resolveWebDir({}, dir)).toBe(dir);
    expect(resolveWebDir({ RELEVO_WEB_DIR: "  " }, dir)).toBe(dir);
    expect(resolveWebDir({}, "/nowhere")).toBeNull();
  });
});
