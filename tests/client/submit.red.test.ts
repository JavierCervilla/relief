/**
 * `relevo-client submit` (proposed unit): a submission sent right after a push is not lost. The desk's
 * clone fetches about once a minute, and a head it lacks makes submit answer `500`; JOIN.md says to
 * repeat the same request with the same `Idempotency-Key`. The client waits before the first try and
 * repeats a `500` with that key until the desk answers `202`.
 */

import { describe, expect, it } from "vitest";

import type { LoopDeps } from "../../src/client/loop.js";
import type { DeskAnswer } from "../../src/mcp/desk-client.js";

const JOIN_SHA = "a".repeat(64);
const LEASE = "L-0123456789";
const PR = "https://github.com/javiercervilla/relief/pull/7";
const HEAD = "b".repeat(40);
const SUBMISSION = "S-0123456789";

interface SubmitOptions {
  joinSha256: string;
  leaseId: string;
  prUrl: string;
  headSha: string;
}
type SubmitUnit = (deps: LoopDeps, options: SubmitOptions) => Promise<unknown>;

/** Loaded at run time, so this file loads and its case fails (red) while the module does not exist yet. */
async function loadSubmitUnit(): Promise<SubmitUnit> {
  const path = "../../src/client/submit.ts";
  const mod = (await import(/* @vite-ignore */ new URL(path, import.meta.url).href)) as { submitUnit: SubmitUnit };
  return mod.submitUnit;
}

function answer(status: number, json: unknown, bodySha256 = ""): DeskAnswer {
  return { status, text: JSON.stringify(json), json, retryAfterS: null, bodySha256, headers: new Headers() };
}

interface Sent {
  path: string;
  body: unknown;
  key: string | undefined;
  at: number;
}

function fakeDesk(statuses: number[]): { deps: LoopDeps; sent: Sent[]; slept: number[] } {
  const sent: Sent[] = [];
  const slept: number[] = [];
  let clock = 0;
  const deps: LoopDeps = {
    desk: {
      join: async () => answer(200, "JOIN", JOIN_SHA),
      call: async (_method, path, body, extra) => {
        sent.push({ path, body, key: extra?.["idempotency-key"], at: clock });
        const status = statuses.shift() ?? 500;
        if (status === 202) return answer(202, { submission_id: SUBMISSION, state: "judging" });
        return answer(status, { error: "internal_error", message: "internal error" });
      },
    },
    sleep: async (s) => {
      slept.push(s);
      clock += s;
    },
    stopRequested: () => false,
    newKey: () => `key-${sent.length}-${Math.random().toString(36).slice(2, 10)}`,
  };
  return { deps, sent, slept };
}

describe("relevo-client submit", () => {
  it("waits for the desk's clone, then repeats a 500 with the same Idempotency-Key until 202", async () => {
    const submitUnit = await loadSubmitUnit();
    const { deps, sent } = fakeDesk([500, 500, 202]);
    const outcome = await submitUnit(deps, { joinSha256: JOIN_SHA, leaseId: LEASE, prUrl: PR, headSha: HEAD });
    expect(outcome).toEqual({ outcome: "submitted", submission_id: SUBMISSION });
    const submits = sent.filter((s) => s.path === "/desk/v1/submit");
    expect(submits).toHaveLength(3);
    expect(submits[0]?.body).toEqual({ lease_id: LEASE, pr_url: PR, head_sha: HEAD });
    expect(submits[0]?.at).toBeGreaterThanOrEqual(60);
    expect(new Set(submits.map((s) => s.key)).size).toBe(1);
    expect(submits[0]?.key).toMatch(/^key-/);
  });
});
