/**
 * The login in flight, kept in the tab's session storage while the person
 * is at the issuer: the PKCE verifier, the state that must come back, and
 * where to return. It is read once and dropped, so a code cannot be
 * replayed in this tab.
 */

import { z } from "zod";

export const PENDING_KEY = "relevo.login";

const PendingSchema = z.object({
  state: z.string().min(1),
  verifier: z.string().min(43).max(128),
  next: z.string().startsWith("/"),
});
export type Pending = z.infer<typeof PendingSchema>;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function savePending(store: Store, pending: Pending): void {
  store.setItem(PENDING_KEY, JSON.stringify(pending));
}

/** The login in flight, without dropping it. */
export function peekPending(store: Store): Pending | null {
  const raw = store.getItem(PENDING_KEY);
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = PendingSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** The login in flight, dropped as it is read. */
export function takePending(store: Store): Pending | null {
  const pending = peekPending(store);
  store.removeItem(PENDING_KEY);
  return pending;
}
