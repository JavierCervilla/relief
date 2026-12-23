/**
 * The end of the session, put off while the page holds what the person can
 * see only once (RELE-90): a new token stays until they say they saved it,
 * and only then does the page leave for the sign-in.
 */

import { useCallback, useLayoutEffect, useRef } from "preact/hooks";

/** Holds the page, or lets it go; an end put off happens then. */
export type Hold = (on: boolean) => void;

export function useHeldExpiry(onExpired: () => void) {
  const held = useRef(false);
  const ended = useRef(false);
  const expired = useCallback(() => {
    if (held.current) ended.current = true;
    else onExpired();
  }, [onExpired]);
  const hold = useCallback<Hold>((on) => {
    held.current = on;
    if (on || !ended.current) return;
    ended.current = false;
    onExpired();
  }, [onExpired]);
  // Signed out by hand: that already left, so no end is still to come.
  useLayoutEffect(() => () => {
    ended.current = false;
  }, []);
  return { expired, hold };
}

/** Holds the page while `on`, and lets it go when the screen leaves. */
export function useHold(hold: Hold, on: boolean): void {
  useLayoutEffect(() => {
    if (!on) return;
    hold(true);
    return () => hold(false);
  }, [hold, on]);
}
