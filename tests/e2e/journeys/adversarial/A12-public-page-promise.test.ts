/**
 * Adversarial pass on the public page (RELE-43). The promise: `/` and `/es` serve the public page when the
 * built web has it, static HTML with no script; and the page's «What is not there yet» list never drifts
 * from the README's «Qué no hay todavía»: the drift test fails if a README item is missing from a page, or
 * if a page names one the README no longer has.
 *
 * H1 and H2 were reproduced breaks, fixed in RELE-43 round 2 (`/es/` serves the Spanish page; the drift
 * test reads the list item by item and flags a `data-readme` outside it); they stay as plain gates. A
 * «probe held» is an attack the page withstood.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { serveWeb } from "../../../../src/http/web.js";
import { pageMissing, readmeMissing } from "../../../docs/public-page.drift.test.js";

const ROOT = join(import.meta.dirname, "..", "..", "..", "..");
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");

const INDEX = "<!doctype html><title>Relevo · app</title>";
const HOME = "<!doctype html><html lang=en><title>Relevo · public</title>";
const HOME_ES = "<!doctype html><html lang=es><title>Relevo · pública</title>";

let dir = "";
let server: Server | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "relevo-public-adv-"));
  writeFileSync(join(dir, "index.html"), INDEX);
  mkdirSync(join(dir, "pages"));
  writeFileSync(join(dir, "pages", "home.html"), HOME);
  writeFileSync(join(dir, "pages", "home.es.html"), HOME_ES);
});
afterEach(async () => {
  await new Promise((done) => (server === undefined ? done(null) : server.close(done)));
  server = undefined;
  rmSync(dir, { recursive: true, force: true });
});

/** Serves `dir` the way the desk does for a path outside `/desk/`; resolves to its base URL. */
async function serve(): Promise<string> {
  server = createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://desk.invalid").pathname;
    void serveWeb(res, { method: req.method ?? "", pathname }, { dir }, null);
  });
  await new Promise((done) => server?.listen(0, "127.0.0.1", () => done(null)));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** The HTML of the `<section>` whose heading has `id`, out of a page. */
function section(html: string, id: string): string {
  const start = html.indexOf(`<h2 id="${id}"`);
  return html.slice(start, html.indexOf("</section>", start));
}

/** Inserts `li` as the last item of the «What is not there yet» list of `html`. */
function withExtraItem(html: string, li: string): string {
  const start = html.indexOf('<h2 id="not-yet"');
  const end = html.indexOf("</ul>", start);
  return `${html.slice(0, end)}${li}\n${html.slice(end)}`;
}

describe("adversarial · the public page (RELE-43)", () => {
  it("H1 (A6, fixed in RELE-43 r2): a person who types /es/ reads the Spanish page, not the app's «Sign in»", async () => {
    const base = await serve();
    const answer = await fetch(`${base}/es/`, { redirect: "manual" });
    const body = await answer.text();
    // Either the page itself or a redirect to /es: never the app's index, which with JS lands on
    // an English «Sign in» and without JS is a blank page.
    const landed = answer.status === 200 ? body : (answer.headers.get("location") ?? "");
    expect(landed === HOME_ES || landed.endsWith("/es")).toBe(true);
  });

  it("H2 (A12, fixed in RELE-43 r2): a page item of «What is not there yet» without data-readme makes the drift check fail", () => {
    const readme = readmeMissing(read("README.md"));
    for (const page of ["web/pages/home.html", "web/pages/home.es.html"]) {
      // An editor adds an item to the page's list and forgets the attribute: the page now names
      // something the README does not have, which the README says the test catches.
      const drifted = withExtraItem(read(page), '<li><b>Payments.</b> There are none.</li>');
      expect(pageMissing(drifted)).not.toEqual(readme);
    }
  });

  it("H2 (A12, fixed in RELE-43 r2): an item moved out of «What is not there yet» makes the drift check fail", () => {
    const readme = readmeMissing(read("README.md"));
    const html = read("web/pages/home.html");
    // The list's FIRST item, whatever it is today (RELE-23 removed «Despliegue», which used to be first): moved to the
    // start of the earlier list, it keeps the page's document order, so only a check that knows where the list ends
    // can see it left. A later item would reorder the page and pass even with that boundary gone (round 3 mutant).
    const item = /<li data-readme="[^"]+">.*?<\/li>/.exec(section(html, "not-yet"))?.[0] ?? "";
    const key = /data-readme="([^"]+)"/.exec(item)?.[1] ?? "";
    expect(key).toBe(readme[0]);
    // The item now reads as something Relevo never does, and the lists still compare equal.
    const moved = html.replace(item, "").replace('<ol class="pub-rules">', `<ol class="pub-rules">${item}`);
    expect(section(moved, "not-yet")).not.toContain(key);
    expect(pageMissing(moved)).not.toEqual(readme);
  });

  it("probe held: /, /es, encoded /es and query strings serve the pages; other paths the index", async () => {
    const base = await serve();
    const cases: [string, string][] = [
      ["/", HOME], ["/es", HOME_ES], ["/%65s", HOME_ES], ["/es?ref=x", HOME_ES], ["/?lang=es", HOME],
      ["/ES", INDEX], ["/en", INDEX], ["/es/inbox", INDEX], ["/es%00", INDEX],
    ];
    for (const [path, want] of cases) {
      const answer = await fetch(`${base}${path}`);
      expect({ path, body: await answer.text() }).toEqual({ path, body: want });
      expect(answer.headers.get("cache-control")).toBe("no-cache");
    }
    const head = await fetch(`${base}/es`, { method: "HEAD" });
    expect({ status: head.status, length: head.headers.get("content-length") }).toEqual({
      status: 200,
      length: String(Buffer.byteLength(HOME_ES)),
    });
    expect((await fetch(`${base}/es`, { method: "POST" })).status).toBe(404);
  });

  it("probe held: a home.html linked to a file outside the web is not served at /", async () => {
    const outside = mkdtempSync(join(tmpdir(), "relevo-public-out-"));
    try {
      writeFileSync(join(outside, "secret.html"), "OUTSIDE-THE-WEB-DIR");
      rmSync(join(dir, "pages", "home.html"));
      symlinkSync(join(outside, "secret.html"), join(dir, "pages", "home.html"));
      const base = await serve();
      const answer = await fetch(`${base}/`);
      expect({ status: answer.status, body: await answer.text() }).toEqual({ status: 200, body: INDEX });
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("probe held: the built pages carry no script, no inline style and no handler the CSP would refuse", () => {
    for (const page of ["web/pages/home.html", "web/pages/home.es.html"]) {
      const html = read(page);
      expect({ page, found: html.match(/<script|\sstyle=|\son[a-z]+=|javascript:/gi) }).toEqual({ page, found: null });
    }
  });
});
