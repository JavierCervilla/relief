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

/**
 * The changed test-tree files and every test-tree file that uses one on the head: it imports it,
 * or names it (reads a fixture by path, spawns a helper), the relation mutantTargets uses for a
 * mutant. A changed snapshot brings in its test. Guardián round 2 on #48 (qa-adversario).
 */
function affectedTests(changed, texts, read) {
  const touched = new Set(changed.filter((file) => file.startsWith("tests/")));
  const tests = new Set(touched);
  if (touched.size === 0) return tests;
  for (const file of touched) {
    const snap = SNAPSHOT.exec(file);
    if (snap) tests.add(`${snap[1]}/${snap[2]}`);
  }
  const names = [...touched].map((file) => basename(file));
  const uses = (path, text) => names.some((name) => text.includes(name)) || importClosure(path, read).some((file) => touched.has(file));
  for (const [path, text] of texts) if (!tests.has(path) && uses(path, text)) tests.add(path);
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
