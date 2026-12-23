/**
 * The end of the session, put off while the page holds what the person can
 * see only once (RELE-90): a new token stays until they say they saved it.
 * Then the desk is asked again, since they may have signed in meanwhile in
 * another tab, and only a session still ended leaves for the sign-in.
 */

import { useCallback, useLayoutEffect, useRef } from "preact/hooks";

/** Holds the page, or lets it go. */
export type Hold = (on: boolean) => void;

export function useHeldExpiry(onExpired: () => void) {
  const held = useRef(false);
  const ended = useRef(false);
  const left = useRef(false);
  const expired = useCallback(() => {
    if (held.current) ended.current = true;
    else if (!left.current) onExpired();
  }, [onExpired]);
  /** Whether an end was put off, so the desk must be asked again. */
  const release = useCallback(() => {
    held.current = false;
    const due = ended.current && !left.current;
    ended.current = false;
    return due;
  }, []);
  const keep = useCallback(() => {
    held.current = true;
  }, []);
  // The page left already, by hand or not: a late 401 moves it no more.
  useLayoutEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);
  return { expired, keep, release };
}

/** Holds the page while `on`, and lets it go when the screen leaves. */
export function useHold(hold: Hold, on: boolean): void {
  useLayoutEffect(() => {
    if (!on) return;
    hold(true);
    return () => hold(false);
  }, [hold, on]);
}
