/**
 * The states of the sign-in screen (the canvas of RELE-37, board 07): to
 * start, «Check your email» while the person is at the issuer, «You're not
 * on this desk» (the desk's 403), and «Session expired», plus the moments
 * between them.
 */

import { safeNext } from "../router.js";

export type SignInState =
  | { kind: "start"; next: string; expired: boolean }
  | { kind: "check-email"; next: string }
  | { kind: "finishing" }
  | { kind: "not-on-desk"; sub: string }
  | { kind: "failed"; next: string }
  | { kind: "unavailable" }
  | { kind: "offline"; next: string };

/** Where the screen opens, from its query and whether a login is in flight. */
export function initialSignIn(
  query: URLSearchParams,
  pending: boolean,
): SignInState {
  const next = safeNext(query.get("next"));
  if (query.has("code")) return { kind: "finishing" };
  if (query.has("error")) return { kind: "failed", next };
  if (query.get("expired") === "1") {
    return { kind: "start", next, expired: true };
  }
  if (pending) return { kind: "check-email", next };
  return { kind: "start", next, expired: false };
}
