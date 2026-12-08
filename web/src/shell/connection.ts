/**
 * The link with the desk: the inbox, read every 30 s while the tab is
 * visible and again when it comes back. A 401 means the session ended.
 */

import { useEffect, useState } from "preact/hooks";

import { getInbox, type Inbox } from "../api/client.js";

export type ConnState = "online" | "retrying" | "offline";

export const POLL_MS = 30_000;

export interface Connection {
  state: ConnState;
  inbox: Inbox | null;
}

/** The next state after a read: one miss is retrying, two are offline. */
export function nextState(prev: ConnState, status: number): ConnState {
  if (status > 0 && status < 500) return "online";
  return prev === "online" ? "retrying" : "offline";
}

export function useConnection(onExpired: () => void): Connection {
  const [conn, setConn] = useState<Connection>({
    state: "online",
    inbox: null,
  });
  useEffect(() => {
    const read = async () => {
      if (document.visibilityState !== "visible") return;
      const answer = await getInbox(fetch);
      if (answer.status === 401) return onExpired();
      setConn((c) => ({
        state: nextState(c.state, answer.status),
        inbox: answer.ok ? answer.data : c.inbox,
      }));
    };
    void read();
    const timer = setInterval(() => void read(), POLL_MS);
    document.addEventListener("visibilitychange", read);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", read);
    };
  }, [onExpired]);
  return conn;
}
