import { describe, expect, it } from "vitest";

import type { Result } from "../api/call.js";
import type { UnitPage, UnitSummary } from "../api/units.js";
import { nextAfter, oldestFirst, readQueue } from "./queue.js";

function summary(n: number, proposedAt: string): UnitSummary {
  return {
    id: `U-relief-${String(n).padStart(4, "0")}`,
    summary: "s",
    repo: "javiercervilla/relief",
    level: "solid",
    kind: "fix",
    state: "proposed",
    proposed_at: proposedAt,
    state_since: proposedAt,
  };
}

const A = summary(12, "2026-12-03T07:02:00Z");
const B = summary(14, "2026-12-03T09:18:00Z");
const C = summary(15, "2026-12-02T18:40:00Z");
const ids = (units: readonly UnitSummary[]) => units.map((u) => u.id);

describe("the inbox list", () => {
  it("puts the oldest proposal first", () => {
    expect(ids(oldestFirst([A, B, C]))).toEqual([C.id, A.id, B.id]);
  });

  it("breaks a tie by id", () => {
    const twin = summary(11, A.proposed_at);
    expect(ids(oldestFirst([A, twin]))).toEqual([twin.id, A.id]);
  });

  it("follows the cursor and sorts the pages together", async () => {
    const pages: Record<string, UnitPage> = {
      first: { units: [B], next_cursor: "p2" },
      p2: { units: [A, C], next_cursor: null },
    };
    const asked: (string | null)[] = [];
    const answer = await readQueue((cursor) => {
      asked.push(cursor);
      const data = pages[cursor ?? "first"] as UnitPage;
      return Promise.resolve({ ok: true, status: 200, data });
    });
    expect(asked).toEqual([null, "p2"]);
    expect(answer.ok && ids(answer.data)).toEqual([C.id, A.id, B.id]);
  });

  it("stops at a cursor it already followed", async () => {
    let reads = 0;
    await readQueue(() => {
      reads += 1;
      const data = { units: [A], next_cursor: "more" };
      return Promise.resolve({ ok: true, status: 200, data });
    });
    expect(reads).toBe(2);
  });

  it("reads every page, however many there are", async () => {
    const asked: (string | null)[] = [];
    const answer = await readQueue((cursor) => {
      asked.push(cursor);
      const n = asked.length;
      const units = [n === 9 ? C : { ...B, id: `${B.id}-${String(n)}` }];
      const data = { units, next_cursor: n === 9 ? null : `p${String(n)}` };
      return Promise.resolve({ ok: true, status: 200, data });
    });
    expect(asked).toHaveLength(9);
    expect(answer.ok && answer.data[0]?.id).toBe(C.id);
  });

  it("gives back the answer of a page that failed", async () => {
    const failed: Result<UnitPage> = { ok: false, status: 503, error: null };
    expect(await readQueue(() => Promise.resolve(failed))).toEqual(failed);
  });

  it("opens the next unit when one leaves, else the one before", () => {
    const list = [C, A, B];
    expect(nextAfter(list, A.id)).toBe(B.id);
    expect(nextAfter(list, B.id)).toBe(A.id);
    expect(nextAfter([A], A.id)).toBeNull();
    expect(nextAfter(list, "U-relief-0099")).toBe(C.id);
  });
});
