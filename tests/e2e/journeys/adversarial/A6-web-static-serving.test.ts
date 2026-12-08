/**
 * Adversarial pass on the web the desk serves (RELE-41). The README promises: a file that exists is
 * served with its type (the ones in `assets/` carry their hash and are cached for good), a path with
 * no extension gets `index.html`, and nothing outside the directory nor any dotfile is served.
 * `it.fails` is an open finding (its body asserts the promise); `it` is a probe the desk held.
 */

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { serveWeb } from "../../../../src/http/web.js";

const INDEX = "<!doctype html><title>Relevo</title>";
const OUTSIDE = "OUTSIDE-THE-WEB-DIR";
const IMMUTABLE = "immutable";

let root = "";
let server: Server | undefined;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "relevo-web-adv-"));
});
afterEach(async () => {
  await new Promise((done) => (server === undefined ? done(null) : server.close(done)));
  server = undefined;
  rmSync(root, { recursive: true, force: true });
});

/** A built web in `dir`: its index and one hashed asset. */
function buildWeb(dir: string): void {
  mkdirSync(join(dir, "assets"), { recursive: true });
  writeFileSync(join(dir, "index.html"), INDEX);
  writeFileSync(join(dir, "assets", "app-1a2b.js"), "export {};");
}

/** Serves `dir` the way the desk does for a path outside `/desk/`; resolves to its base URL. */
async function serve(dir: string): Promise<string> {
  server = createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://desk.invalid").pathname;
    void serveWeb(res, { method: req.method ?? "", pathname }, { dir }, null);
  });
  await new Promise((done) => server?.listen(0, "127.0.0.1", () => done(null)));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe("adversarial · the web's static serving (RELE-41)", () => {
  it.fails("fix-forward H4: a symlink inside the web directory does not serve a file outside it", async () => {
    const dir = join(root, "dist");
    buildWeb(dir);
    writeFileSync(join(root, "outside.txt"), OUTSIDE);
    // A deploy that links an asset instead of copying it (or a dependency's file the build linked).
    symlinkSync(join(root, "outside.txt"), join(dir, "assets", "linked.txt"));
    const base = await serve(dir);
    const answer = await fetch(`${base}/assets/linked.txt`);
    const body = await answer.text();
    expect(body).not.toContain(OUTSIDE);
    expect(answer.status).toBe(404);
  });

  it.fails("fix-forward H5: index.html is never cached for good, wherever the operator puts the web", async () => {
    // RELEVO_WEB_DIR=/srv/assets/relevo: the word `assets` is in the operator's path, not in the web's.
    const dir = join(root, "assets", "relevo");
    buildWeb(dir);
    const base = await serve(dir);
    for (const path of ["/", "/index.html", "/disputes"]) {
      const answer = await fetch(`${base}${path}`);
      expect(await answer.text()).toBe(INDEX);
      expect(answer.headers.get("cache-control") ?? "").not.toContain(IMMUTABLE);
    }
  });

  it("probe held: traversal, encoded slashes, backslashes, NUL and dotfiles never leave the directory", async () => {
    const dir = join(root, "dist");
    buildWeb(dir);
    writeFileSync(join(dir, ".env"), "SECRET=1");
    writeFileSync(join(root, "package.json"), OUTSIDE);
    const base = await serve(dir);
    const hostile = [
      "/..%2fpackage.json",
      "/assets/..%2f..%2fpackage.json",
      "/assets/..%5c..%5cpackage.json",
      "/%2e%2e/package.json",
      "/assets/.%2e/.%2e/package.json",
      "/.env",
      "/assets/%2e%65nv",
      "/assets/app-1a2b.js%00.html",
    ];
    for (const path of hostile) {
      const answer = await fetch(`${base}${path}`);
      const body = await answer.text();
      expect(body, path).not.toContain(OUTSIDE);
      expect(body, path).not.toContain("SECRET");
      expect(answer.headers.get("content-security-policy"), path).toContain("default-src 'self'");
    }
  });

  it("probe held: HEAD answers the GET's headers and no body; other methods are a 404 with the CSP", async () => {
    const dir = join(root, "dist");
    buildWeb(dir);
    const base = await serve(dir);
    const head = await fetch(`${base}/assets/app-1a2b.js`, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(await head.text()).toBe("");
    for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) {
      const answer = await fetch(`${base}/`, { method });
      expect(answer.status, method).toBe(404);
      expect(answer.headers.get("content-security-policy"), method).toContain("frame-ancestors 'none'");
    }
  });
});
