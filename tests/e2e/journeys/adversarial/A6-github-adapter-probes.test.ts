/**
 * Adversarial pass on RELE-22, round 1: probes the GitHub client held at 990fae5, kept as gates. The
 * promise: the token goes only in the `authorization` header of requests to the API, never in an error
 * or a redirect, and every call is aborted past its own limit, its body included. (Its probes of the
 * artifact zip went away with the reader of artifacts, which the desk stopped using in RELE-53.)
 *
 * Where the repo's own tests use a fake `fetch`, these use Node's real one against a local server: a
 * fake cannot show that `redirect: "manual"` hands back the 302, or that the time limit still holds
 * once the headers came and the body stalls.
 */

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GithubApi } from "../../../../src/desk/github/api.js";

const TOKEN = "ghs_0123456789abcdefghijABCDEFGHIJ";

describe("A3 · Node's real fetch against a local server", () => {
  let server: Server;
  let base = "";
  const followed: string[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === "/stall-body") {
        res.writeHead(200, { "content-type": "application/json" });
        res.write('{"check_runs":');
        return;
      }
      if (req.url === "/moved") {
        res.writeHead(302, { location: `${base}/elsewhere?sig=secret` }).end();
        return;
      }
      if (req.url?.startsWith("/elsewhere") === true) followed.push(req.headers.authorization ?? "no token");
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  /** Node's real fetch, with the local server in the place of GitHub's API. */
  const local = (input: string | URL | Request, init?: RequestInit): Promise<Response> =>
    fetch(String(input).replace("https://api.github.com", base), init);

  it("a body that stalls after the headers is cut at the call's limit, and the error names no token", async () => {
    const api = new GithubApi({ token: TOKEN, fetch: local, timeoutMs: 200 });
    const started = Date.now();
    const error = await api.json(await api.get("/stall-body"), "check runs").then(() => null, (e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(String((error as Error).message) + String((error as Error).stack)).not.toContain(TOKEN);
  });

  it("a redirect throws without being followed, and the error names neither token nor URL", async () => {
    const api = new GithubApi({ token: TOKEN, fetch: local });
    const error = await api.json(await api.get("/moved"), "check runs").then(() => null, (e: unknown) => e as Error);
    expect(error?.message).toBe("github: check runs: HTTP 302");
    expect(followed).toEqual([]);
  });
});
