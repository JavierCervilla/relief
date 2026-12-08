/**
 * Where a finished login lands. The section opens only once the desk
 * confirms the new session, so nothing decides a redirect from the
 * session answer the sign-in has just made stale.
 */

import type { Finish } from "./sign-in.js";
import type { SignInState } from "./sign-in-state.js";

export type Landing = { kind: "go"; next: string } | SignInState;

export async function land(
  result: Finish,
  confirm: () => Promise<boolean>,
): Promise<Landing> {
  if (result.kind === "not-on-desk") return result;
  if (result.kind === "failed") return { kind: "failed", next: "/inbox" };
  if (await confirm()) return { kind: "go", next: result.next };
  return { kind: "failed", next: result.next };
}
