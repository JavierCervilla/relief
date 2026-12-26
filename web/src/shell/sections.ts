/** The sections of the desk's web (no «Projects»: RELE-37), by group. */

import type { Inbox } from "../api/client.js";
import type { MessageKey } from "../i18n/i18n.js";
import type { IconName } from "./icons.js";

/** What the shell knows to count: null until the desk answered. */
export interface Tally {
  inbox: Inbox | null;
  /** The open feature requests (RELE-71). */
  requests: number | null;
}

/** What a person decides, what they follow, and the desk itself. */
export type Group = "decide" | "track" | "desk";

export interface Section {
  path: string;
  name: MessageKey;
  icon: IconName;
  /** A queue of `GET /desk/v1/inbox`, the open requests, or nothing. */
  counts: "proposed" | "needs_review" | "disputes" | "requests" | null;
  /** Null for a phone's hub, which lists a group. */
  group: Group | null;
}

const INBOX: Section = { path: "/inbox", name: "nav.inbox", icon: "inbox",
  counts: "proposed", group: "decide" };
const REQUESTS: Section = { path: "/requests", name: "nav.requests",
  icon: "ask", counts: "requests", group: "decide" };

export const SECTIONS: readonly Section[] = [
  INBOX,
  REQUESTS,
  { path: "/review", name: "nav.review", icon: "review",
    counts: "needs_review", group: "track" },
  { path: "/disputes", name: "nav.disputes", icon: "split",
    counts: "disputes", group: "track" },
  { path: "/ledger", name: "nav.ledger", icon: "log", counts: null,
    group: "track" },
  { path: "/tokens", name: "nav.tokens", icon: "key", counts: null,
    group: "desk" },
];

export const TRACK: Section = { path: "/track", name: "nav.track",
  icon: "review", counts: null, group: null };
export const ACCOUNT: Section = { path: "/account", name: "nav.account",
  icon: "account", counts: null, group: null };

/** A phone's tab bar: the two queues to decide, and the two hubs. */
export const TABS: readonly Section[] = [INBOX, REQUESTS, TRACK, ACCOUNT];

export const inGroup = (group: Group): readonly Section[] =>
  SECTIONS.filter((s) => s.group === group);

/** The hub a phone opens the section from; null for a tab of its own. */
export function hubOf(section: Section): Section | null {
  if (section.group === "track") return TRACK;
  return section.group === "desk" ? ACCOUNT : null;
}

/** The section's count in `tally`; null when it counts nothing or is unread. */
export function countOf(section: Section, tally: Tally): number | null {
  const counts = section.counts;
  if (counts === null) return null;
  if (counts === "requests") return tally.requests;
  return tally.inbox?.[counts].count ?? null;
}

/** `/inbox/U-…` and `/requests/FR-…` are still their list's section. */
export function sectionOf(path: string): Section | null {
  if (path.startsWith("/inbox/")) return INBOX;
  if (path.startsWith("/requests/")) return REQUESTS;
  return [...SECTIONS, TRACK, ACCOUNT].find((s) => path === s.path) ?? null;
}
