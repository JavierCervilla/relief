/**
 * RELE-62: which mutations a PR's diff can affect. Pure units, outside tests/integration/ so the
 * mutant runs read them: the battery's own SEL mutations are caught here. The CLI end of the same
 * selection, in a git repo, is tests/integration/mutate-changed.test.ts.
 */

import { describe, expect, it } from "vitest";

import { changedSelection, importClosure, MUTATION_LIST } from "../../scripts/mutant-select.mjs";

const M = (id: string, file: string, from = "a", to = "b") => ({ id, what: id, file, from, to });
const MUTATIONS = [M("A1", "src/a.ts"), M("B1", "src/b.ts"), M("C1", "src/c.ts"), M("R1", "README.md")];
const TEXTS = new Map([
  ["tests/a.test.ts", 'import { a } from "../src/a.js";\n'],
  ["tests/b.test.ts", 'import { h } from "./support/helper.js";\n'],
  ["tests/support/helper.ts", 'export { b } from "../../src/b.js";\n'],
  ["tests/readme.test.ts", 'readFileSync("README.md")\n'],
]);
const SOURCES = new Map([
  ["src/a.ts", "export const a = 1;\n"],
  ["src/b.ts", 'import { c } from "./c.js";\nexport const b = c;\n'],
  ["src/c.ts", "export const c = 1;\n"],
]);
const read = (file: string) => TEXTS.get(file) ?? SOURCES.get(file);
const pick = (changed: string[], base = MUTATIONS) =>
  changedSelection({ mutations: MUTATIONS, baseMutations: base, changed, texts: TEXTS, read });

describe("RELE-62 · mutations chosen by the diff", () => {
  it("a changed source file selects its own mutations only", () => {
    expect(pick(["src/a.ts"])).toEqual({ all: false, ids: ["A1"], removed: [] });
  });

  it("a changed test selects the mutations of every source it reaches, through helpers and imports", () => {
    expect(importClosure("tests/b.test.ts", read)).toEqual(["tests/support/helper.ts", "src/b.ts", "src/c.ts"]);
    expect(pick(["tests/b.test.ts"])).toEqual({ all: false, ids: ["B1", "C1"], removed: [] });
  });

  it("a changed test selects the mutations of a file it names", () => {
    expect(pick(["tests/readme.test.ts"])).toEqual({ all: false, ids: ["R1"], removed: [] });
  });

  it("a new or changed entry of the list is selected; an untouched one is not", () => {
    const base = [M("A1", "src/a.ts", "x"), M("B1", "src/b.ts"), M("C1", "src/c.ts")];
    expect(pick([MUTATION_LIST], base)).toEqual({ all: false, ids: ["A1", "R1"], removed: [] });
  });

  it("a change to what every mutant run depends on selects the whole battery", () => {
    for (const file of ["vitest.config.ts", "package-lock.json", "package.json", "scripts/mutate.mjs", "scripts/mutant-targets.mjs", "scripts/mutant-select.mjs"]) {
      expect(pick([file]).all).toBe(true);
    }
  });

  it("a diff that reaches no mutation selects none", () => {
    expect(pick(["docs/notes.md", "src/unmutated.ts"])).toEqual({ all: false, ids: [], removed: [] });
  });
});

// Guardián round 1 (verificador): the selection read only the head side, so a PR that deleted or
// weakened a test selected nothing and passed while the whole battery had a survivor.
describe("RELE-62 · the diff is read on both sides", () => {
  const baseRead = (file: string) => read(file);
  const pickSides = (changed: string[], head: (file: string) => string | undefined, texts = TEXTS) =>
    changedSelection({ mutations: MUTATIONS, baseMutations: MUTATIONS, changed, texts, read: head, baseRead });

  it("a deleted test selects what it reached and named on the base", () => {
    const texts = new Map([...TEXTS].filter(([path]) => path !== "tests/a.test.ts" && path !== "tests/readme.test.ts"));
    const head = (file: string) => (texts.has(file) || SOURCES.has(file) ? read(file) : undefined);
    expect(pickSides(["tests/a.test.ts", "tests/readme.test.ts"], head, texts).ids).toEqual(["A1", "R1"]);
  });

  it("a test that stops importing or naming its target still selects it", () => {
    const weak = 'it("one", () => {});\n';
    const texts = new Map([...TEXTS, ["tests/a.test.ts", weak], ["tests/readme.test.ts", weak]]);
    const head = (file: string) => texts.get(file) ?? SOURCES.get(file);
    expect(pickSides(["tests/a.test.ts", "tests/readme.test.ts"], head, texts).ids).toEqual(["A1", "R1"]);
  });

  it("a changed helper selects what every test importing it reaches", () => {
    const texts = new Map([...TEXTS, ["tests/support/helper.ts", "export const b = 0;\n"]]);
    const head = (file: string) => texts.get(file) ?? SOURCES.get(file);
    const both = (file: string) => (file === "tests/support/helper.ts" ? TEXTS.get(file) : head(file));
    const pickHelper = changedSelection({ mutations: MUTATIONS, baseMutations: MUTATIONS, changed: ["tests/support/helper.ts"], texts, read: head, baseRead: both });
    expect(pickHelper.ids).toEqual(["B1", "C1"]);
  });

  it("a changed fake that imports no source selects what the tests using it reach", () => {
    const texts = new Map([
      ...TEXTS,
      ["tests/support/fake.ts", "export const fake = 0;\n"],
      ["tests/c.test.ts", 'import { c } from "../src/c.js";\nimport { fake } from "./support/fake.js";\n'],
    ]);
    const head = (file: string) => texts.get(file) ?? SOURCES.get(file);
    const both = changedSelection({ mutations: MUTATIONS, baseMutations: MUTATIONS, changed: ["tests/support/fake.ts"], texts, read: head, baseRead: head });
    expect(both.ids).toEqual(["C1"]);
  });

  // Guardián round 2 (qa-adversario): a changed test-tree file reached its tests only through imports.
  const pickWith = (extra: Array<[string, string]>, changed: string[]) => {
    const texts = new Map([...TEXTS, ...extra]);
    const head = (file: string) => texts.get(file) ?? SOURCES.get(file);
    return changedSelection({ mutations: MUTATIONS, baseMutations: MUTATIONS, changed, texts, read: head, baseRead: head }).ids;
  };

  it("a changed fixture selects what the tests that read it by path reach", () => {
    const reader = 'import { c } from "../src/c.js";\nreadFileSync("tests/fixtures/report.json");\n';
    expect(pickWith([["tests/fixtures/report.json", "{}"], ["tests/c.test.ts", reader]], ["tests/fixtures/report.json"])).toEqual(["C1"]);
  });

  it("a changed helper that a test spawns selects what that test reaches", () => {
    const spawner = 'import { c } from "../src/c.js";\nspawnSync("node", ["tests/support/cli.mjs"]);\n';
    expect(pickWith([["tests/support/cli.mjs", "x"], ["tests/c.test.ts", spawner]], ["tests/support/cli.mjs"])).toEqual(["C1"]);
  });

  it("a changed snapshot selects what its test reaches", () => {
    const test = 'import { c } from "../src/c.js";\n';
    expect(pickWith([["tests/c.test.ts", test]], ["tests/__snapshots__/c.test.ts.snap"])).toEqual(["C1"]);
  });

  it("a side-effect import is followed like any other", () => {
    expect(importClosure("tests/s.test.ts", (file) => (file === "tests/s.test.ts" ? 'import "../src/c.js";\n' : read(file)))).toEqual(["src/c.ts"]);
  });

  it("an entry removed from the list is reported, since it can no longer run", () => {
    const base = [...MUTATIONS, M("Z9", "src/z.ts")];
    expect(pick([MUTATION_LIST], base).removed).toEqual(["Z9"]);
  });
  // RELE-67 (fix-forward of the round 3 pass on #48): what a test reads by path, wherever it is.
  it("a changed file outside tests/ that a test reads by path selects what that test reaches", () => {
    const reader = 'import { c } from "../src/c.js";\nreadFileSync("docs/contracts/examples/Unit.json");\n';
    expect(pickWith([["tests/c.test.ts", reader]], ["docs/contracts/examples/Unit.json"])).toEqual(["C1"]);
  });

  it("a test that reads the changed file's folder whole selects what it reaches", () => {
    const reader = 'import { c } from "../src/c.js";\nreaddirSync("docs/contracts/examples");\n';
    expect(pickWith([["tests/c.test.ts", reader]], ["docs/contracts/examples/Other.json"])).toEqual(["C1"]);
  });

  it("a folder is named only whole: a longer path that starts with it is not a read of it", () => {
    const reader = 'import { c } from "../src/c.js";\nreaddirSync("docs/contracts/examples-old");\n';
    expect(pickWith([["tests/c.test.ts", reader]], ["docs/contracts/examples/Other.json"])).toEqual([]);
  });

  it("a fixture read by a helper selects what the tests importing that helper reach", () => {
    const helper = 'export const load = () => readFileSync("tests/fixtures/report.json");\n';
    const test = 'import { c } from "../src/c.js";\nimport { load } from "./support/load.js";\n';
    const extra: Array<[string, string]> = [["tests/support/load.ts", helper], ["tests/c.test.ts", test], ["tests/fixtures/report.json", "{}"]];
    expect(pickWith(extra, ["tests/fixtures/report.json"])).toEqual(["C1"]);
  });

  it.each(["README.md", ".github/workflows/ci.yml", ".living-canvas/lock.json"])(
    "%s is not followed by name: its readers check text against the whole code (Javier, 2026-12-18)",
    (file) => {
      const reader = `import { c } from "../src/c.js";\nreadFileSync("${file}");\n`;
      // README.md keeps its own mutation (R1): a changed file always selects its own.
      expect(pickWith([["tests/c.test.ts", reader]], [file])).not.toContain("C1");
    },
  );

  it("a config a test reads by path is followed like a fixture", () => {
    const reader = 'import { c } from "../src/c.js";\nreadFileSync("desk.config.json");\n';
    expect(pickWith([["tests/c.test.ts", reader]], ["desk.config.json"])).toEqual(["C1"]);
  });

  it("a source file named by a test is reached by its imports, not by name", () => {
    const walker = 'import { c } from "../src/c.js";\n// walks src/a.ts as text\n';
    expect(pickWith([["tests/c.test.ts", walker]], ["src/a.ts"])).toEqual(["A1"]);
  });

  it("a script a test spawns, which reads a changed fixture, brings in that test", () => {
    const cli = 'readFileSync("tests/fixtures/report.json");\n';
    const test = 'import { c } from "../src/c.js";\nspawnSync("node", ["tests/support/report-cli.mjs"]);\n';
    const extra: Array<[string, string]> = [["tests/support/report-cli.mjs", cli], ["tests/c.test.ts", test], ["tests/fixtures/report.json", "{}"]];
    expect(pickWith(extra, ["tests/fixtures/report.json"])).toEqual(["C1"]);
  });

  it("the naming chain is followed past one step: a helper of a helper", () => {
    const inner = 'export const raw = () => readFileSync("tests/fixtures/report.json");\n';
    const outer = 'import { raw } from "./inner.js";\nexport const load = raw;\n';
    const test = 'import { c } from "../src/c.js";\nimport { load } from "./support/outer.js";\n';
    const extra: Array<[string, string]> = [
      ["tests/support/inner.ts", inner],
      ["tests/support/outer.ts", outer],
      ["tests/c.test.ts", test],
      ["tests/fixtures/report.json", "{}"],
    ];
    expect(pickWith(extra, ["tests/fixtures/report.json"])).toEqual(["C1"]);
  });
});
