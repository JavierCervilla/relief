/**
 * Red test of a Relevo desk unit: intake took a proposal whose `allowed_paths` name a protected file.
 * J3 rejects any submission that touches it (protected wins), so the unit asks an agent for a change
 * that the judge can never accept. U-relief-0047 lost a submission that way, with `JOIN.md`.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { intake } from "../../src/desk/intake.js";
import { proposal, RED_PATH, world, type World } from "./intake-fakes.js";

let w: World;
beforeEach(() => {
  w = world();
});
afterEach(() => w.store.close());

/** What intake answers to a proposal with these `allowed_paths`: `accepted`, or the reason and its detail. */
async function allowing(paths: string[], own: string[] = []): Promise<string> {
  const result = await intake({ ...proposal(), allowed_paths: paths, protected_paths: own }, w);
  return result.accepted ? "accepted" : `${result.reason}: ${result.detail}`;
}

describe("allowed_paths that name a protected file", () => {
  it("are refused, naming the file, and nothing else is", async () => {
    for (const path of ["JOIN.md", "package.json", "web/package.json", ".github/workflows/ci.yml", RED_PATH]) {
      expect(await allowing(["src/**", path])).toMatch(/^invalid_unit: /);
      expect(await allowing(["src/**", path])).toContain(path);
    }
    // What the proposal itself protects counts too.
    expect(await allowing(["src/**", "src/keep.ts"], ["src/keep.ts"])).toMatch(/^invalid_unit: .*src\/keep\.ts/);
    // A glob can reach a protected file and others: J3 decides on each one.
    expect(await allowing(["**/*.json", "*.md", "src/**"])).toBe("accepted");
    expect(await allowing(["src/desk/intake.ts", "README.md"])).toBe("accepted");
    // The refused ones left nothing behind.
    expect([w.store.unit("U-relief-0002")?.state, w.store.unit("U-relief-0003")]).toEqual(["proposed", null]);
  });
});
