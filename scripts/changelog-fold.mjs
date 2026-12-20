/**
 * Folds the units' changelog fragments into CHANGELOG.md. A desk unit writes its entry to
 * `changes/<unit id>.md` instead of CHANGELOG.md: every unit starts from an older base, and two
 * units that both add a line at the top of the changelog conflict as soon as one merges, so the
 * other's pull request gets no CI and the judge loses it. After each merge to main the
 * `changelog-fold` workflow runs this, which moves every fragment under «[No publicado]», newest
 * unit first, and deletes the fragments.
 *
 * Usage: node scripts/changelog-fold.mjs [root]. Prints how many fragments it folded.
 */

import { readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const UNRELEASED = "## [No publicado]\n\n";
/** A fragment is one Markdown file under changes/; anything else there is left alone. */
export const isFragment = (name) => name.endsWith(".md");

/** The changelog with each fragment's text right under «[No publicado]», in the order given. */
export function fold(changelog, fragments) {
  const at = changelog.indexOf(UNRELEASED);
  if (at === -1 || changelog.indexOf(UNRELEASED, at + 1) !== -1) {
    throw new Error("CHANGELOG.md must have exactly one «## [No publicado]» heading followed by a blank line");
  }
  const entries = fragments.map((text) => text.trim()).filter((text) => text !== "");
  if (entries.length === 0) return changelog;
  const head = changelog.slice(0, at + UNRELEASED.length);
  return head + entries.map((text) => `${text}\n\n`).join("") + changelog.slice(head.length);
}

/** Folds `root`'s changes/ into its CHANGELOG.md and deletes the fragments. Returns how many. */
export function foldRepo(root) {
  const dir = join(root, "changes");
  // Newest unit first: unit ids grow, so a later unit's file sorts after an earlier one's.
  const names = readdirSync(dir).filter(isFragment).sort().reverse();
  if (names.length === 0) return 0;
  const path = join(root, "CHANGELOG.md");
  const texts = names.map((name) => readFileSync(join(dir, name), "utf8"));
  writeFileSync(path, fold(readFileSync(path, "utf8"), texts));
  for (const name of names) unlinkSync(join(dir, name));
  return names.length;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const count = foldRepo(process.argv[2] ?? process.cwd());
  process.stdout.write(`changelog-fold: ${count} fragment(s) folded into CHANGELOG.md\n`);
}
