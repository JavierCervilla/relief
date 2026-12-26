/**
 * The link with the desk: the inbox and the open feature requests, read
 * every 30 s while the tab is visible and again when it comes back. A 401
 * on the inbox means the session ended.
 */

import { useCallback, useEffect, useState } from "preact/hooks";

import { getInbox, type Inbox } from "../api/client.js";
import { getOpenRequests } from "../api/feature-requests.js";

export type ConnState = "online" | "retrying" | "offline";

export const POLL_MS = 30_000;

export interface Connection {
  state: ConnState;
  inbox: Inbox | null;
  /** How many feature requests wait for a mark (RELE-71). */
  requests: number | null;
}

/** The next state after a read: one miss is retrying, two are offline. */
export function nextState(prev: ConnState, status: number): ConnState {
  if (status > 0 && status < 500) return "online";
  return prev === "online" ? "retrying" : "offline";
}

async function openRequests(): Promise<number | null> {
  const answer = await getOpenRequests(fetch);
  return answer.ok ? answer.data.length : null;
}

/** The link, and `refresh` to read the counts now (after a decision). */
export type LiveConnection = Connection & { refresh: () => void };

export function useConnection(onExpired: () => void): LiveConnection {
  const [conn, setConn] =
    useState<Connection>({ state: "online", inbox: null, requests: null });
  const read = useCallback(async () => {
    if (document.visibilityState !== "visible") return;
    const [answer, open] = await Promise.all([getInbox(fetch), openRequests()]);
    if (answer.status === 401) return onExpired();
    setConn((c) => ({
      state: nextState(c.state, answer.status),
      inbox: answer.ok ? answer.data : c.inbox,
      requests: open ?? c.requests,
    }));
  }, [onExpired]);
  useEffect(() => {
    void read();
    const timer = setInterval(() => void read(), POLL_MS);
    document.addEventListener("visibilitychange", read);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", read);
    };
  }, [read]);
  const refresh = useCallback(() => void read(), [read]);
  return { ...conn, refresh };
}
