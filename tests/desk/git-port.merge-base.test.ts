/**
 * `ExecGitPort.mergeBase` (RELE-53) on a throwaway repo: J6 runs the repros on the merge base of
 * `repro_commit` and the clone's copy of the default branch (`refs/remotes/origin/<branch>`).
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ExecGitPort } from "../../src/desk/git-port.js";
import { TempRepo } from "./judge/scenarios.js";

let repo: TempRepo;
let git: ExecGitPort;
let fork = "";
let head = "";
beforeAll(() => {
  repo = new TempRepo();
  repo.write("src/a.ts", "export {};\n");
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "a");
  fork = repo.git("rev-parse", "HEAD");
  head = repo.commitOn(fork, () => repo.write("src/b.ts", "export {};\n"));
  const later = repo.commitOn(fork, () => repo.write("src/c.ts", "export {};\n"));
  repo.git("update-ref", "refs/remotes/origin/trunk", later);
  repo.git("update-ref", "refs/heads/local-only", later);
  git = new ExecGitPort(repo.dir);
});
afterAll(() => repo.dispose());

describe("mergeBase", () => {
  it("is the fork point of the commit and origin's copy of the branch", async () => {
    expect(await git.mergeBase(head, "trunk")).toBe(fork);
  });

  it("reads only origin's branches: a local branch, or one origin does not have, is null", async () => {
    expect(await git.mergeBase(head, "local-only")).toBeNull();
    expect(await git.mergeBase(head, "missing")).toBeNull();
  });

  it("a commit the clone does not have is null", async () => {
    expect(await git.mergeBase("0".repeat(40), "trunk")).toBeNull();
  });

  it.each(["-trunk", "../trunk", "trunk..x", "trunk/", "a//b", "trunk.lock", "HEAD@{1}", "--all", "", "trunk^", "trunk~1", "trunk:src/a.ts"])(
    "a branch name that is not plain (%j) is null, and never reaches git as an option",
    async (branch) => {
      expect(await git.mergeBase(head, branch)).toBeNull();
    },
  );

  it("a commit that is not a full SHA throws: it never reaches git", async () => {
    await expect(git.mergeBase("HEAD", "trunk")).rejects.toThrow();
  });
});
