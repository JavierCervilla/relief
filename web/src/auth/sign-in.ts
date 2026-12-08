/**
 * The web's login (RELE-41), end to end: send the browser to the issuer
 * with a fresh PKCE pair, and when it comes back, trade the code for an
 * access token and the token for the desk's session cookie.
 */

import {
  getLoginClient,
  openSession,
  type LoginClient,
} from "../api/client.js";
import type { Fetch } from "../api/call.js";
import { authorizeUrl, discover, exchangeCode } from "./authkit.js";
import { savePending, takePending } from "./pending.js";
import { randomToken, s256 } from "./pkce.js";

export const CALLBACK_PATH = "/sign-in";

export interface SignInDeps {
  fetch: Fetch;
  store: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  /** The page's origin; the issuer sends the browser back to it. */
  origin: string;
}

export type Finish =
  | { kind: "signed-in"; next: string }
  | { kind: "not-on-desk"; sub: string }
  | { kind: "failed" };

/** The issuer's login page to go to, or null when the desk has none. */
export async function startSignIn(
  deps: SignInDeps,
  next: string,
): Promise<string | null> {
  const client = await getLoginClient(deps.fetch);
  if (!client.ok) return null;
  const endpoints = await discover(client.data.issuer, deps.fetch);
  if (endpoints === null) return null;
  const verifier = randomToken();
  const state = randomToken();
  savePending(deps.store, { state, verifier, next });
  const redirectUri = deps.origin + CALLBACK_PATH;
  const challenge = await s256(verifier);
  const req = { client: client.data, redirectUri, challenge, state };
  return authorizeUrl(endpoints.authorize, req);
}

async function accessToken(
  deps: SignInDeps,
  client: LoginClient,
  code: string,
  verifier: string,
): Promise<string | null> {
  const endpoints = await discover(client.issuer, deps.fetch);
  if (endpoints === null) return null;
  const redirectUri = deps.origin + CALLBACK_PATH;
  const req = { client, redirectUri, code, verifier };
  return exchangeCode(endpoints.token, req, deps.fetch);
}

/** Finishes the login the issuer sent back in `query`. */
export async function finishSignIn(
  deps: SignInDeps,
  query: URLSearchParams,
): Promise<Finish> {
  const pending = takePending(deps.store);
  const code = query.get("code");
  if (pending === null || code === null) return { kind: "failed" };
  if (query.get("state") !== pending.state) return { kind: "failed" };
  const client = await getLoginClient(deps.fetch);
  if (!client.ok) return { kind: "failed" };
  const token = await accessToken(deps, client.data, code, pending.verifier);
  if (token === null) return { kind: "failed" };
  const session = await openSession(deps.fetch, token);
  if (session.ok) return { kind: "signed-in", next: pending.next };
  const sub = session.error?.error === "not_on_desk" ? session.error.sub : null;
  return sub ? { kind: "not-on-desk", sub } : { kind: "failed" };
}
