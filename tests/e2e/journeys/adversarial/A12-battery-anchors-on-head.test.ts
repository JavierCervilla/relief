/**
 * Adversarial pass on RELE-61 (qa-adversario): the battery that knows how to go red.
 *
 * Promise (README, ci.yml): the aggregate «Gate · mutation battery (all shards)» is green only
 * when every shard is, and a mutation whose `from` no longer occurs exactly once in its file is
 * a survivor (`mutate.mjs`, RELE-38 round 3). The diff moved three anchors without updating
 * `mutations.json`: RJ49 (`checks-step.ts`, the ci_red line now sits inside a block), RC10
 * (`desk.config.json` names no shard) and GH13 (`checks.ts`, `retryRed` copies the REF guard of
 * `conclusions`). Shard 34/60 failed on the PR's own CI with «GH13: its "from" occurs 2 times»,
 * and `node scripts/mutate.mjs --self-test` exits 1 on the head.
 *
 * This runs in `npm test` (the gate job), minutes before shard 1's self-test would say it.
 */

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

interface Mutation { id: string; file: string; from: string }

const mutations = JSON.parse(readFileSync("scripts/mutations.json", "utf8")) as Mutation[];

describe("A12 · every mutation of the battery still has its anchor", () => {
  it("each `from` occurs exactly once in its file on this head", () => {
    const wrong = mutations
      .map((m) => ({ id: m.id, count: m.from === "" ? 0 : readFileSync(m.file, "utf8").split(m.from).length - 1 }))
      .filter((m) => m.count !== 1)
      .map((m) => `${m.id}:${String(m.count)}`);
    expect(wrong).toEqual([]);
  });
});
