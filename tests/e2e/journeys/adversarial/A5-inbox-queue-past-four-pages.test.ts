/**
 * Adversarial pass on «Inbox» (RELE-44). The README promises the `proposed` units of `GET /desk/v1/units`, the
 * oldest first. The desk pages newest `state_since` first (`readings.ts`), so the web has to read every page: it
 * stopped at four, and with 201 proposals the one that has waited longest was not in the list.
 */

import { describe, expect, it } from "vitest";

import type { UnitPage, UnitSummary } from "../../../../web/src/api/units.js";
import { readQueue } from "../../../../web/src/inbox/queue.js";

const PAGE = 50;
const FOUR_PAGES = 4 * PAGE;

function unit(n: number): UnitSummary {
  const at = new Date(Date.UTC(2026, 11, 1) + n * 60_000).toISOString();
  return {
    id: `U-relief-${String(n).padStart(4, "0")}`,
    summary: `Proposal ${n}`,
    repo: "javiercervilla/relief",
    level: "solid",
    kind: "fix",
    state: "proposed",
    proposed_at: at,
    state_since: at,
  };
}

/** The desk's pages: newest first, `PAGE` per page, a cursor while there is more. */
function deskPages(total: number) {
  const newestFirst = Array.from({ length: total }, (_, i) => unit(i + 1)).reverse();
  return (cursor: string | null) => {
    const from = cursor === null ? 0 : Number(cursor);
    const units = newestFirst.slice(from, from + PAGE);
    const next = from + PAGE < total ? String(from + PAGE) : null;
    const data: UnitPage = { units, next_cursor: next };
    return Promise.resolve({ ok: true as const, status: 200, data });
  };
}

describe("H5 (A5): more proposals than four pages", () => {
  it("control: with 200, the oldest opens first", async () => {
    const answer = await readQueue(deskPages(FOUR_PAGES));
    expect(answer.ok && answer.data[0]?.id).toBe("U-relief-0001");
  });

  it("with 201, the proposal that waited longest is still the first", async () => {
    const answer = await readQueue(deskPages(FOUR_PAGES + 1));
    expect(answer.ok && answer.data[0]?.id).toBe("U-relief-0001");
  });
});
