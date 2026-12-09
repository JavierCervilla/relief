/**
 * A person who already has a session and opens «Sign in» to start (from
 * the public page's link, say) goes on to the desk instead of signing in
 * again (RELE-43). The screen's other states are a login in flight, so
 * they stay.
 */

import { initialSignIn } from "./sign-in-state.js";

/** Where to send a signed-in person who opened «Sign in», or null. */
export function alreadyIn(
  query: URLSearchParams,
  pending: boolean,
): string | null {
  const state = initialSignIn(query, pending);
  return state.kind === "start" ? state.next : null;
}
