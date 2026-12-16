/**
 * Which mutations a PR's diff can affect (RELE-62). On a PR the battery runs only these; the whole
 * battery runs every night on main and bisects a red to its commit. A mutation this misses is not
 * counted caught: it is not run on the PR, and the night runs it.
 *
 * Selected: the mutations of a changed file; those of every source a changed test reaches through
 * its relative imports, or names (it reads the file as text or spawns it); and the entries of
 * mutations.json that are new or changed. A change to what every mutant run depends on selects
 * the whole battery.
 */

import { dirname, join, normalize } from "node:path";

import { mutantTargets } from "./mutant-targets.mjs";

export const GLOBAL = [
  "vitest.config.ts",
  "package.json",
  "package-lock.json",
  "scripts/mutate.mjs",
  "scripts/mutant-targets.mjs",
  "scripts/mutant-select.mjs",
];

const SPECIFIER = /(?:from\s+|import\s*\(\s*|require\s*\(\s*)["'](\.{1,2}\/[^"']+)["']/g;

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

/** `{ all: true }` for the whole battery, else the ids of the mutations the diff can affect. */
export function changedSelection({ mutations, baseMutations, changed, texts, read }) {
  if (changed.some((file) => GLOBAL.includes(file))) return { all: true, ids: [] };
  const tests = changed.filter((file) => file.startsWith("tests/"));
  const reached = new Set(changed);
  for (const test of tests) for (const file of importClosure(test, read)) reached.add(file);
  const base = new Map(baseMutations.map((m) => [m.id, entryKey(m)]));
  const listChanged = changed.includes("scripts/mutations.json");
  const affected = (m) =>
    reached.has(m.file) ||
    (tests.length > 0 && mutantTargets(m.file, texts).some((target) => tests.includes(target))) ||
    (listChanged && base.get(m.id) !== entryKey(m));
  return { all: false, ids: mutations.filter(affected).map((m) => m.id) };
}
