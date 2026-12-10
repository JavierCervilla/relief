/** The four sections of the desk's web (no «Projects»: RELE-37). */

import type { Inbox } from "../api/client.js";
import type { MessageKey } from "../i18n/i18n.js";

export interface Section {
  path: string;
  name: MessageKey;
  /** What it counts, from `GET /desk/v1/inbox`; the ledger counts nothing. */
  count: (inbox: Inbox) => number | null;
}

export const SECTIONS: readonly Section[] = [
  { path: "/inbox", name: "nav.inbox", count: (i) => i.proposed.count },
  { path: "/review", name: "nav.review", count: (i) => i.needs_review.count },
  { path: "/disputes", name: "nav.disputes", count: (i) => i.disputes.count },
  { path: "/ledger", name: "nav.ledger", count: () => null },
];

/** `/inbox/U-…` is still «Inbox»: its open unit (RELE-44). */
export function sectionOf(path: string): Section | null {
  if (path.startsWith("/inbox/")) return SECTIONS[0] as Section;
  return SECTIONS.find((s) => path === s.path) ?? null;
}
