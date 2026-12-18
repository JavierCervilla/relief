/**
 * Which mutations a PR's diff can affect (RELE-62). On a PR the battery runs only these; the whole
 * battery runs every night on main and bisects a red to its commit. A mutation this misses is not
 * counted caught: it is not run on the PR, and the night runs it.
 *
 * Selected: the mutations of a changed file; those of every source a changed test reaches through
 * its relative imports, or names (it reads the file as text or spawns it); and the entries of
 * mutations.json that are new or changed. A change to what every mutant run depends on selects
 * the whole battery.
 *
 * Both sides of the diff count (Guardián round 1 on #48): a changed test is read as it is on the
 * head and as it was on the base, so a test the PR deletes, or weakens until it no longer imports
 * or names its target, still selects what it used to catch, and the shard fails on the survivor.
 * A changed file under tests/ (helper, fixture, spawned script, snapshot) counts as a change to
 * every test that imports or names it. An entry the PR removes from mutations.json cannot run: it
 * is returned in `removed` for review to see.
 */

import { basename, dirname, join, normalize } from "node:path";

export const GLOBAL = [
  "vitest.config.ts",
  "package.json",
  "package-lock.json",
  "scripts/mutate.mjs",
  "scripts/mutant-targets.mjs",
  "scripts/mutant-select.mjs",
];

/** The battery's list. Its tests name it through this, not by path: see the RELE-65 guard. */
export const MUTATION_LIST = "scripts/mutations.json";

// `import "./x.js"` (a side-effect import) counts too: it runs the file like any other import.
const SPECIFIER = /(?:from\s+|import\s*\(\s*|import\s+|require\s*\(\s*)["'](\.{1,2}\/[^"']+)["']/g;

/** The existing file a relative specifier names, trying the extensions TypeScript resolves. */
function resolveFrom(file, spec, read) {
  const base = normalize(join(dirname(file), spec));
  const stem = base.replace(/\.(m?js)$/, "");
  const candidates = [base, `${stem}.ts`, `${stem}.mts`, `${stem}.mjs`, `${stem}.js`, join(base, "index.ts")];
  return candidates.find((candidate) => typeof read(candidate) === "string");
}

/** Every file `start` reaches through relative imports, breadth first, without `start` itself. */
export function importClosure(start, read) {
  const seen = new Set([start]);
  const queue = [start];
  const order = [];
  while (queue.length > 0) {
    const file = queue.shift();
    for (const [, spec] of (read(file) ?? "").matchAll(SPECIFIER)) {
      const target = resolveFrom(file, spec, read);
      if (target === undefined || seen.has(target)) continue;
      seen.add(target);
      order.push(target);
      queue.push(target);
    }
  }
  return order;
}

const entryKey = (m) => JSON.stringify([m.file, m.from, m.to]);

const SNAPSHOT = /^(.+)\/__snapshots__\/([^/]+)\.snap$/;

/** A folder named whole between quotes, as `readdirSync("docs/contracts/examples")` does. */
const namesFolder = (text, folder) => ["\"", "'", "`"].some((q) => text.includes(`${q}${folder}${q}`) || text.includes(`${q}${folder}/${q}`));

/** Code a test imports: a change to it reaches the tests through the import relation, never by name. */
const CODE = /\.(ts|mts|cts|tsx|js|mjs|cjs)$/;
const TEST_FILE = /\.test\.(ts|mts|js|mjs)$/;

/**
 * Files outside tests/ never followed by name (Javier, 2026-12-18): docs, workflows and the living
 * canvas are read by tests that check their text against the whole code (the README drift test,
 * the canvas walk), so following them selected 700 to 990 of ~1000 mutations on every PR, which
 * all touch README and the lock. What they leave out the nightly battery runs and bisects. The list
 * has its own rule in changedSelection.
 */
const TEXT_GATED = (file) => file.endsWith(".md") || file.startsWith(".github/") || file.startsWith(".living-canvas/") || file === MUTATION_LIST;

/**
 * The changed test-tree files and every test-tree file that uses a changed file on the head: it
 * imports a changed test-tree file, or names a changed file (a fixture, a contract example, a doc
 * it reads by path, a script it spawns), or names the folder a changed file is in (it reads it
 * whole). What comes in counts as changed in turn, to a fixed point: for the import relation every
 * file, for the naming one the support files only (a helper a test spawns), so a test that imports
 * a helper that reads a fixture comes in (RELE-67, Guardián round 3 on #48).
 *
 * Code outside tests/ (src/, scripts/) is reached by imports, not by name: a test that names a
 * source in a comment or a walk would pull in its whole import closure, and on relief's tree that
 * turned almost every code PR into the whole battery (RELE-67, measured on main).
 */
function affectedTests(changed, texts, read) {
  const tests = new Set(changed.filter((file) => file.startsWith("tests/")));
  for (const file of changed) {
    const snap = SNAPSHOT.exec(file);
    if (snap) tests.add(`${snap[1]}/${snap[2]}`);
  }
  // A changed test-tree file is followed by name whatever it is (RELE-62); one that comes in, only
  // when it is support (a helper, a fixture), not another test. The list has its own rule below.
  const nameable = (file) => (file.startsWith("tests/") ? !TEST_FILE.test(file) : !CODE.test(file) && !TEXT_GATED(file));
  const named = new Set(changed.filter((file) => file.startsWith("tests/") || nameable(file)));
  // Folders under tests/ are left out: tests name them to build sandboxes (mkdirSync), not to read
  // them, and none reads one whole today.
  const folders = new Set([...named].map((file) => dirname(file)).filter((folder) => folder.includes("/") && !folder.startsWith("tests/")));
  const uses = (path, text) =>
    [...named].some((file) => text.includes(basename(file))) ||
    [...folders].some((folder) => namesFolder(text, folder)) ||
    importClosure(path, read).some((file) => tests.has(file));
  for (let grew = true; grew; ) {
    grew = false;
    for (const [path, text] of texts) {
      if (tests.has(path) || !uses(path, text)) continue;
      tests.add(path);
      if (nameable(path)) named.add(path);
      grew = true;
    }
  }
  return tests;
}

/**
 * `{ all: true }` for the whole battery, else the ids of the mutations the diff can affect and the
 * ids the PR removes from mutations.json. `read` gives a file on the head, `baseRead` on the base.
 */
export function changedSelection({ mutations, baseMutations, changed, texts, read, baseRead = () => undefined }) {
  if (changed.some((file) => GLOBAL.includes(file))) return { all: true, ids: [], removed: [] };
  const tests = affectedTests(changed, texts, read);
  const reached = new Set(changed);
  for (const test of tests) {
    for (const file of [...importClosure(test, read), ...importClosure(test, baseRead)]) reached.add(file);
  }
  const sides = [...tests].flatMap((test) => [read(test), baseRead(test)].map((text) => [test, text]));
  const names = (m) => sides.some(([test, text]) => test !== m.file && text?.includes(basename(m.file)) === true);
  const base = new Map(baseMutations.map((m) => [m.id, entryKey(m)]));
  const listChanged = changed.includes(MUTATION_LIST);
  const affected = (m) => reached.has(m.file) || names(m) || (listChanged && base.get(m.id) !== entryKey(m));
  const kept = new Set(mutations.map((m) => m.id));
  const removed = listChanged ? baseMutations.map((m) => m.id).filter((id) => !kept.has(id)) : [];
  return { all: false, ids: mutations.filter(affected).map((m) => m.id), removed };
}
