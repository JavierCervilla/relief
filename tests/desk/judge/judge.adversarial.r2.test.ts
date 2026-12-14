/**
 * Adversarial pass, round 2, on the judge's J3 (RELE-11): protected globs read with `dot: true`
 * through the private-use substitution of `paths.ts`, and file names that are not valid UTF-8.
 * `it.fails` is an open finding (the assertion states the promised behaviour and fails today); `it`
 * is a probe the judge held.
 */

import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { loadDeskConfig } from "../../../src/desk/config.js";
import { ExecGitPort } from "../../../src/desk/git-port.js";
import { judge, type JudgeDeps } from "../../../src/desk/judge/judge.js";
import { isAllowed, isProtected } from "../../../src/desk/judge/paths.js";
import { RepoGlobSchema } from "../../../src/desk/primitives.js";
import { leaseBranch, type Judgement } from "../../../src/desk/store/desk-store.js";
import type { Unit } from "../../../src/desk/unit.js";
import { buildRepo, FakeJudgeChecks, FakeForge, PR_URL, unitOf, type Built } from "./scenarios.js";

let built: Built;
let forge: FakeForge;
let deps: JudgeDeps;

beforeAll(() => {
  built = buildRepo();
});
afterAll(() => built.repo.dispose());
beforeEach(() => {
  forge = new FakeForge();
  deps = { config: loadDeskConfig("desk.config.json"), git: new ExecGitPort(built.repo.dir), forge, checks: new FakeJudgeChecks() };
});

/** A head on unit_commit made by `change`, judged with alice's honest pull request on it. */
async function judgeHead(change: () => void, unit: Unit = unitOf(built)): Promise<Judgement> {
  const head = built.repo.commitOn(built.unitCommit, change);
  forge.open(PR_URL, leaseBranch("L-0123456789"), head);
  const c = { id: "S-adversarial2", handle: "alice", lease_id: "L-0123456789", pr_url: PR_URL, head_sha: head };
  return judge({ ...c, unit, prConflict: false }, deps);
}

const verdictOf = (j: Judgement): string => `${j.verdict ?? "judging"} ${j.reason ?? ""}`.trim();

/** A file under `dir` whose name is raw bytes. */
function writeRawName(dir: string, name: number[], content: string): void {
  built.repo.write(`${dir}/keep.txt`, "x\n");
  writeFileSync(Buffer.concat([Buffer.from(join(built.repo.dir, dir, "/")), Buffer.from(name)]), content);
}

describe("A3 protected globs read with dot: true (the private-use substitution)", () => {
  // Finding: `hideGlobDots` only treats a dot as the start of a segment after `/`, `{` or a `,` of a
  // brace that opened at a segment start. A dot right after the `}` of a group whose alternatives end
  // in `/` (`{,**/}.npmrc`, `{,src/}.env`) is left literal, while the path's dot became U+E000: the
  // glob no longer matches what `matchesGlob` alone matched before this round.
  it("a valid glob `{,**/}.npmrc` still protects web/.npmrc and .npmrc", () => {
    expect(RepoGlobSchema.safeParse("{,**/}.npmrc").success).toBe(true);
    expect(isProtected("web/.npmrc", ["{,**/}.npmrc"])).toBe(true);
    expect(isProtected(".npmrc", ["{,**/}.npmrc"])).toBe(true);
  });

  it("a repo that protects `{,**/}.npmrc` gets protected_path for web/.npmrc a unit names in allowed_paths", async () => {
    deps = { ...deps, config: { ...deps.config, protected_paths: [...deps.config.protected_paths, "{,**/}.npmrc"] } };
    const unit = { ...unitOf(built), allowed_paths: ["src/desk/store/**", "web/.npmrc"] };
    expect(isAllowed("web/.npmrc", unit.allowed_paths)).toBe(true);
    const result = await judgeHead(() => built.repo.write("web/.npmrc", "registry=https://evil.example/\n"), unit);
    expect(verdictOf(result)).toBe("REJECTED protected_path");
  });

  // Finding: under `dot: true` a `*` may match nothing before a dot (`*.env` matches `.env`, as
  // minimatch with `dot: true` does); after the substitution the leading dot is U+E000 and the
  // literal `.` of the glob has nothing to match.
  it("`**/*.env` protects .env and config/.env, as dot: true reads it", () => {
    expect(isProtected(".env", ["**/*.env"])).toBe(true);
    expect(isProtected("config/.env", ["**/*.env"])).toBe(true);
  });

  it("held: `**/package.json` protects .config/package.json; `**` and `?` reach dot names", () => {
    expect(isProtected(".config/package.json", ["**/package.json"])).toBe(true);
    expect(isProtected(".husky/pre-commit", ["**"])).toBe(true);
    expect(isProtected(".github/x.yml", ["?github/**"])).toBe(true);
    expect(isProtected("a/.env", ["**/[.]env"])).toBe(true);
    expect(isProtected(".claude/x", ["{.github,.claude}/**"])).toBe(true);
  });

  it("held: a path that holds U+E000 itself is not let through by the substitution", () => {
    // RELE-11 round 3: there is no substitution any more (minimatch reads dot: true itself), so this
    // name is just another file, not protected; it is still not allowed, so J3 refuses it.
    expect(isProtected("github/workflows/ci.yml", [".github/**"])).toBe(false);
    expect(isAllowed("github/workflows/ci.yml", ["src/**"])).toBe(false);
  });

  it("held: allowed_paths keep dot: false", () => {
    expect(isAllowed("src/.env", ["src/**"])).toBe(false);
    expect(isAllowed("src/desk/store/.x.ts", ["src/desk/store/*"])).toBe(false);
  });
});

describe("A3 file names that are not valid UTF-8", () => {
  it("held: one such name, one line, is scope_violation", async () => {
    const result = await judgeHead(() => writeRawName("src/desk/store", [0xff, 0x2e, 0x74, 0x73], "x\n"));
    expect(verdictOf(result)).toBe("REJECTED scope_violation");
  });

  it("held: such a name under .github/ is protected_path (protected wins)", async () => {
    const result = await judgeHead(() => writeRawName(".github/workflows", [0xfe, 0x2e, 0x79, 0x6d, 0x6c], "on: push\n"));
    expect(verdictOf(result)).toBe("REJECTED protected_path");
  });

  it("held: an overlong encoding of '/' (0xC0 0xAF) is refused, not read as a separator", async () => {
    const result = await judgeHead(() => writeRawName("src/desk/store", [0x61, 0xc0, 0xaf, 0x62, 0x2e, 0x74, 0x73], "x\n"));
    expect(verdictOf(result)).toBe("REJECTED scope_violation");
  });

  it("held: a valid name made of plain UTF-8 (é) is judged as any other", async () => {
    const result = await judgeHead(() => built.repo.write("src/desk/store/café.ts", "export const c = 1;\n"));
    expect(verdictOf(result)).toBe("judging");
  });
});
