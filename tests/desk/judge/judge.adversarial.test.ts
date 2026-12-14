/**
 * Adversarial pass on the judge's J3 (RELE-11): what the desk computes from git must hold for paths
 * and changes an agent can push to GitHub, not only for the ones the scenarios build. `it.fails` is
 * an open finding (the assertion states the promised behaviour and fails today); `it` is a probe
 * the judge held.
 */

import { chmodSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { loadDeskConfig } from "../../../src/desk/config.js";
import { ExecGitPort } from "../../../src/desk/git-port.js";
import { judge, type JudgeDeps } from "../../../src/desk/judge/judge.js";
import { leaseBranch, type Judgement } from "../../../src/desk/store/desk-store.js";
import { buildRepo, FakeJudgeChecks, FakeForge, PR_URL, SOURCE, unitOf, type Built } from "./scenarios.js";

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

const STORE_DIR = "src/desk/store/";
const lines = (n: number): string => "export const x = 1;\n".repeat(n);

/** A file under src/desk/store/ whose name is raw bytes (git paths are bytes, not UTF-8). */
function writeRawName(name: number[], content: string): void {
  const dir = Buffer.from(join(built.repo.dir, STORE_DIR));
  writeFileSync(Buffer.concat([dir, Buffer.from(name), Buffer.from(".ts")]), content);
}

/** A head on unit_commit made by `change`, judged with alice's honest pull request on it. */
async function judgeHead(change: () => void): Promise<Judgement> {
  const head = built.repo.commitOn(built.unitCommit, change);
  forge.open(PR_URL, leaseBranch("L-0123456789"), head);
  const c = { id: "S-adversarial1", handle: "alice", lease_id: "L-0123456789", pr_url: PR_URL, head_sha: head };
  return judge({ ...c, unit: unitOf(built), prConflict: false }, deps);
}

const verdictOf = (j: Judgement): string => `${j.verdict ?? "judging"} ${j.reason ?? ""}`.trim();

describe("A5 budget: diff_budget_lines counts every line git computes", () => {
  // Finding: two paths that are not valid UTF-8 decode to the same string (U+FFFD) in git's
  // `--numstat` output, which the port reads as utf8; `linesByPath` keys lines by that string, so the
  // last file's count overwrites the first one's and both entries get it. 200 + 1 lines read as 1 + 1.
  it("201 lines in two files with non-UTF-8 names are over a budget of 120", async () => {
    const result = await judgeHead(() => {
      writeRawName([0xfe], lines(200));
      writeRawName([0xff], lines(1));
    });
    expect(verdictOf(result)).toBe("REJECTED scope_violation");
  });

  it("held: the same 201 lines under plain names are over budget", async () => {
    const result = await judgeHead(() => {
      built.repo.write(`${STORE_DIR}fe.ts`, lines(200));
      built.repo.write(`${STORE_DIR}ff.ts`, lines(1));
    });
    expect(verdictOf(result)).toBe("REJECTED scope_violation");
  });

  it("held: a rename that also adds 200 lines is counted under its new path", async () => {
    const result = await judgeHead(() => {
      built.repo.git("mv", SOURCE, `${STORE_DIR}lease2.ts`);
      built.repo.write(`${STORE_DIR}lease2.ts`, `export const lease = 1;\n${lines(200)}`);
    });
    expect(verdictOf(result)).toBe("REJECTED scope_violation");
  });

  it("held: a tab inside a path does not hide the file's lines from the budget", async () => {
    const result = await judgeHead(() => built.repo.write(`${STORE_DIR}a\tb.ts`, lines(200)));
    expect(verdictOf(result)).toBe("REJECTED scope_violation");
  });
});

describe("A3 protected and special files the scenarios do not build", () => {
  it("held: deleting a protected lockfile is protected_path", async () => {
    const result = await judgeHead(() => built.repo.git("rm", "-q", "package.json"));
    expect(verdictOf(result)).toBe("REJECTED protected_path");
  });

  it("held: a manifest nested inside allowed_paths is protected_path", async () => {
    const result = await judgeHead(() => built.repo.write(`${STORE_DIR}package.json`, '{"type":"commonjs"}\n'));
    expect(verdictOf(result)).toBe("REJECTED protected_path");
  });

  it("held: a regular file turned into a symlink in place is scope_violation", async () => {
    const result = await judgeHead(() => {
      unlinkSync(join(built.repo.dir, SOURCE));
      symlinkSync("../../http/server.ts", join(built.repo.dir, SOURCE));
    });
    expect(verdictOf(result)).toBe("REJECTED scope_violation");
  });

  it("held: a new executable file is scope_violation", async () => {
    const result = await judgeHead(() => {
      built.repo.write(`${STORE_DIR}run.ts`, lines(1));
      chmodSync(join(built.repo.dir, STORE_DIR, "run.ts"), 0o755);
    });
    expect(verdictOf(result)).toBe("REJECTED scope_violation");
  });

  it("held: invalid UTF-8 at the very end of a text file is binary (scope_violation)", async () => {
    const content = Buffer.concat([Buffer.from(lines(3)), Buffer.from([0xc3, 0x28])]);
    const result = await judgeHead(() => built.repo.write(`${STORE_DIR}latin.ts`, content));
    expect(verdictOf(result)).toBe("REJECTED scope_violation");
  });

  it("held: renaming a file into a dot name under allowed_paths is scope_violation", async () => {
    const result = await judgeHead(() => built.repo.git("mv", SOURCE, `${STORE_DIR}.lease.ts`));
    expect(verdictOf(result)).toBe("REJECTED scope_violation");
  });
});
