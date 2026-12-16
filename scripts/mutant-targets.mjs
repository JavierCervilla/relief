/**
 * Which files a mutant's `vitest related` run starts from (RELE-62).
 *
 * `vitest related` follows imports, so on its own it misses the tests that read a file as text
 * (README, workflows, desk.config.json) or spawn it as a CLI. Each mutant therefore also passes
 * every file under tests/ that names the mutated file's basename; vitest then runs the tests that
 * are those files or import them. Missing a test can only turn a caught mutant into a survivor,
 * never the reverse: a mutant with no selected test runs with --passWithNoTests and survives.
 */

import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

const TEXT = /\.(ts|mts|mjs|js|json|ya?ml|sh)$/;

/** Every text file under tests/, as a map from its repo-relative path to its content. */
export function testTreeTexts(root) {
  const files = readdirSync(join(root, "tests"), { recursive: true }).filter((file) => TEXT.test(file));
  return new Map(files.map((file) => [join("tests", file), readFileSync(join(root, "tests", file), "utf8")]));
}

/** The mutated file, then every test-tree file that names its basename. */
export function mutantTargets(file, texts) {
  const name = basename(file);
  const naming = [...texts].filter(([path, text]) => path !== file && text.includes(name));
  return [file, ...naming.map(([path]) => path)];
}
