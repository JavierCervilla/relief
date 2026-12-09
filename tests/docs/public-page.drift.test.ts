/**
 * The public page (RELE-43) repeats the README's «Qué no hay todavía» list, in English and in Spanish.
 * Each item of the page carries the README's bold lead in `data-readme`; this test fails when the two
 * lists drift apart, so the page never claims less is missing than the README says.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..", "..");
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");

/** The bold leads of the README's «Qué no hay todavía» items, without their backticks. */
export function readmeMissing(readme: string): string[] {
  const start = readme.indexOf("\n## Qué no hay todavía");
  const end = readme.indexOf("\n## ", start + 1);
  const section = readme.slice(start, end);
  return [...section.matchAll(/^- \*\*(.+?)\*\*/gm)].map((m) => (m[1] ?? "").replaceAll("`", ""));
}

/**
 * Each item of the page's «What is not there yet» list, as its `data-readme` («(no data-readme)» when it
 * has none), then every `data-readme` outside that list, marked as such: an item without the attribute,
 * or one moved to another section, can never compare equal to the README's list.
 */
export function pageMissing(html: string): string[] {
  const start = html.indexOf('<h2 id="not-yet"');
  const end = html.indexOf("</ul>", start);
  const list = start === -1 || end === -1 ? "" : html.slice(start, end);
  const items = [...list.matchAll(/<li\b([^>]*)>/g)].map((m) => /data-readme="([^"]+)"/.exec(m[1] ?? "")?.[1] ?? "(no data-readme)");
  const rest = html.slice(0, Math.max(start, 0)) + (end === -1 ? "" : html.slice(end));
  const outside = [...rest.matchAll(/data-readme="([^"]+)"/g)].map((m) => `(outside the list) ${m[1] ?? ""}`);
  return [...items, ...outside];
}

describe("the public page and the README's «Qué no hay todavía»", () => {
  const readme = readmeMissing(read("README.md"));

  it("the README section has items to compare", () => {
    expect(readme.length).toBeGreaterThan(5);
  });

  for (const page of ["web/pages/home.html", "web/pages/home.es.html"]) {
    it(`${page} lists the same items, in the same order`, () => {
      expect(pageMissing(read(page))).toEqual(readme);
    });
  }

  it("counts an item without data-readme, and one outside the list", () => {
    const page = '<li data-readme="Out">x</li><h2 id="not-yet">N</h2><ul><li data-readme="A">a</li><li>b</li></ul>';
    expect(pageMissing(page)).toEqual(["A", "(no data-readme)", "(outside the list) Out"]);
  });

  it("reads the bold leads, not the text after them", () => {
    const sample = "intro\n## Qué no hay todavía\n\n- **Uno `x`**: a\n- **Dos** b\n- tres\n\n## Otra\n- **No**";
    expect(readmeMissing(sample)).toEqual(["Uno x", "Dos"]);
  });
});
