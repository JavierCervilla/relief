/** The sections of the desk's web (no «Projects»: RELE-37). */

import type { Inbox } from "../api/client.js";
import type { MessageKey } from "../i18n/i18n.js";

/** What the shell knows to count: null until the desk answered. */
export interface Tally {
  inbox: Inbox | null;
  /** The open feature requests (RELE-71). */
  requests: number | null;
}

export interface Section {
  path: string;
  name: MessageKey;
  /** A queue of `GET /desk/v1/inbox`, the open requests, or nothing. */
  counts: "proposed" | "needs_review" | "disputes" | "requests" | null;
}

export const SECTIONS: readonly Section[] = [
  { path: "/inbox", name: "nav.inbox", counts: "proposed" },
  { path: "/review", name: "nav.review", counts: "needs_review" },
  { path: "/disputes", name: "nav.disputes", counts: "disputes" },
  { path: "/requests", name: "nav.requests", counts: "requests" },
  { path: "/ledger", name: "nav.ledger", counts: null },
  { path: "/tokens", name: "nav.tokens", counts: null },
];

/** The section's count in `tally`; null when it counts nothing or is unread. */
export function countOf(section: Section, tally: Tally): number | null {
  const counts = section.counts;
  if (counts === null) return null;
  if (counts === "requests") return tally.requests;
  return tally.inbox?.[counts].count ?? null;
}

/** `/inbox/U-…` is still «Inbox»: its open unit (RELE-44). */
export function sectionOf(path: string): Section | null {
  if (path.startsWith("/inbox/")) return SECTIONS[0] as Section;
  return SECTIONS.find((s) => path === s.path) ?? null;
}
