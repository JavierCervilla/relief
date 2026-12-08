/**
 * What «Sign out» shows depends on the desk's answer: out only when the
 * desk revoked the session or it was already gone (401). A request the
 * desk never heard, or refused, leaves the person signed in, and told so.
 */

import type { Result } from "../api/call.js";

export type SignOutOutcome = "out" | "failed";

export function signOutOutcome(result: Result<undefined>): SignOutOutcome {
  return result.ok || result.status === 401 ? "out" : "failed";
}
