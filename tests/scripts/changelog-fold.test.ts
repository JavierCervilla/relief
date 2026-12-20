/**
 * The units' changelog fragments (decision of 2026-12-20): a unit writes `changes/<unit id>.md`
 * and the fold moves it under «[No publicado]», so two units in flight never conflict on
 * CHANGELOG.md.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { fold, foldRepo } from "../../scripts/changelog-fold.mjs";

const CHANGELOG = "# Changelog\n\n## [No publicado]\n\n### Cambiado — antes (2026-12-19)\n\n- Algo.\n";

describe("fold", () => {
  it("puts each fragment right under «[No publicado]», in the order given, above what was there", () => {
    const out = fold(CHANGELOG, ["### Corregido — B\n\n- Dos.\n", "\n### Corregido — A\n\n- Uno.\n\n\n"]);
    expect(out).toBe(
      "# Changelog\n\n## [No publicado]\n\n### Corregido — B\n\n- Dos.\n\n### Corregido — A\n\n- Uno.\n\n" +
        "### Cambiado — antes (2026-12-19)\n\n- Algo.\n",
    );
  });

  it("leaves the changelog as it is with no fragments, or only empty ones", () => {
    expect(fold(CHANGELOG, [])).toBe(CHANGELOG);
    expect(fold(CHANGELOG, ["\n  \n"])).toBe(CHANGELOG);
  });

  it("refuses a changelog with no «[No publicado]» heading, or with two", () => {
    expect(() => fold("# Changelog\n", ["x"])).toThrow(/exactly one/);
    expect(() => fold(`${CHANGELOG}\n## [No publicado]\n\n`, ["x"])).toThrow(/exactly one/);
  });
});

describe("foldRepo", () => {
  let root = "";
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "changelog-fold-"));
    mkdirSync(join(root, "changes"));
    writeFileSync(join(root, "CHANGELOG.md"), CHANGELOG);
    writeFileSync(join(root, "changes", ".gitkeep"), "");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("folds every fragment, the newest unit first, deletes them and keeps what is not a fragment", () => {
    writeFileSync(join(root, "changes", "U-relief-0012.md"), "### Corregido — doce\n");
    writeFileSync(join(root, "changes", "U-relief-0016.md"), "### Corregido — dieciséis\n");
    expect(foldRepo(root)).toBe(2);
    const out = readFileSync(join(root, "CHANGELOG.md"), "utf8");
    expect(out.indexOf("dieciséis")).toBeLessThan(out.indexOf("doce"));
    expect(out.indexOf("doce")).toBeLessThan(out.indexOf("antes"));
    expect(existsSync(join(root, "changes", "U-relief-0012.md"))).toBe(false);
    expect(existsSync(join(root, "changes", ".gitkeep"))).toBe(true);
  });

  it("does nothing when there is no fragment", () => {
    expect(foldRepo(root)).toBe(0);
    expect(readFileSync(join(root, "CHANGELOG.md"), "utf8")).toBe(CHANGELOG);
  });
});
