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

/** The `data-readme` of each item of a page. */
export function pageMissing(html: string): string[] {
  return [...html.matchAll(/data-readme="([^"]+)"/g)].map((m) => m[1] ?? "");
}

describe("the public page and the README's «Qué no hay todavía»", () => {
  const readme = readmeMissing(read("README.md"));

  it("the README section has items to compare", () => {
    expect(readme.length).toBeGreaterThan(5);
  });

  for (const page of ["web/home.html", "web/home.es.html"]) {
    it(`${page} lists the same items, in the same order`, () => {
      expect(pageMissing(read(page))).toEqual(readme);
    });
  }

  it("reads the bold leads, not the text after them", () => {
    const sample = "intro\n## Qué no hay todavía\n\n- **Uno `x`**: a\n- **Dos** b\n- tres\n\n## Otra\n- **No**";
    expect(readmeMissing(sample)).toEqual(["Uno x", "Dos"]);
  });
});
