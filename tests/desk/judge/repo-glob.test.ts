/**
 * `matchesRepoGlob` with `dot: false` (RELE-11 round 4, H8): the same answers as node's
 * `path.matchesGlob`, which `allowed_paths` and intake's test globs used before, without its
 * backtracking on a glob with many stars in one segment.
 */

import { matchesGlob } from "node:path";

import { describe, expect, it } from "vitest";

import { matchesRepoGlob } from "../../../src/desk/glob-match.js";
import { RepoGlobSchema } from "../../../src/desk/primitives.js";

const GLOBS = [
  "*",
  "**",
  "src/**",
  "src/*",
  "src/**/*.ts",
  "tests/**/*.test.ts",
  "**/package.json",
  "**/*.env",
  "*.env",
  "{,src/}.env",
  "{,**/}.npmrc",
  "{src,lib}/**",
  "src/{a,b}.ts",
  "src/?.ts",
  "src/[ab].ts",
  "src/[a-b].ts",
  "src/[a-c]*.ts",
  "src/[.]env",
  "src/@x+y.ts",
  ".github/**",
  "src/.env",
  "src/*_*_*.ts",
  "a/**/b/**",
];
const PATHS = [
  "a.ts",
  ".env",
  "x.env",
  "src/.env",
  "src/a.ts",
  "src/b.ts",
  "src/c.ts",
  "src/d.ts",
  "src/.a.ts",
  "src/x/y.ts",
  "src/x/.y.ts",
  "lib/z.ts",
  "tests/a.test.ts",
  "tests/.h/a.test.ts",
  "package.json",
  ".config/package.json",
  "web/.npmrc",
  ".npmrc",
  ".github/workflows/ci.yml",
  "src/@x+y.ts",
  "src/a_b_c.ts",
  "a/b/c/b/d",
  "a/.b/b/x",
];

describe("matchesRepoGlob with dot: false", () => {
  it("answers as node's matchesGlob on every schema-valid glob and path here", () => {
    let checked = 0;
    for (const glob of GLOBS) {
      expect({ glob, valid: RepoGlobSchema.safeParse(glob).success }).toEqual({ glob, valid: true });
      for (const path of PATHS) {
        checked += 1;
        expect({ glob, path, got: matchesRepoGlob(path, glob, false) }).toEqual({ glob, path, got: matchesGlob(path, glob) });
      }
    }
    expect(checked).toBe(GLOBS.length * PATHS.length);
  });

  it("answers a many-star glob against a long name at once", () => {
    const started = performance.now();
    // 100 underscores: node's matcher takes about 300 ms here, and its time grows steeply with the
    // length, so a longer name would turn a regression into a hang instead of a red test.
    expect(matchesRepoGlob(`src/desk/store/${"_".repeat(100)}`, "src/desk/store/*_*_*_*_*.ts", false)).toBe(false);
    expect(performance.now() - started).toBeLessThan(50);
  });

  // RELE-52 caps a proposal's stars per segment, not a stored unit's: the judge may still read 20.
  it("answers a stored glob with 20 stars in one segment against a 1000-char name at once", () => {
    const letters = "abcdefghijklmnopqrst";
    const glob = `src/*${letters.split("").join("*")}*Z`;
    const started = performance.now();
    expect(matchesRepoGlob(`src/${letters.repeat(50)}`, glob, true)).toBe(false);
    expect(performance.now() - started).toBeLessThan(50);
  });
});
