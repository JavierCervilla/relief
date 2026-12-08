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
  /** How a retry waits; a timer by default, a test passes its own. */
  wait?: (ms: number) => Promise<void>;
}

/** The longest `Retry-After` a login waits out instead of failing. */
export const MAX_LOGIN_WAIT_S = 10;

export type Finish =
  | { kind: "signed-in"; next: string }
  | { kind: "not-on-desk"; sub: string }
  | { kind: "failed" };

/**
 * Where a login starts: the issuer's page, or why not. Only the desk's 404
 * means it signs nobody in from the web; any other failure, the desk's or
 * the issuer's, is a connection to try again.
 */
export type Start =
  | { kind: "go"; url: string }
  | { kind: "unavailable" }
  | { kind: "offline" };

export async function startSignIn(
  deps: SignInDeps,
  next: string,
): Promise<Start> {
  const client = await getLoginClient(deps.fetch);
  if (!client.ok && client.status === 404) return { kind: "unavailable" };
  if (!client.ok) return { kind: "offline" };
  const endpoints = await discover(client.data.issuer, deps.fetch);
  if (endpoints === null) return { kind: "offline" };
  const verifier = randomToken();
  const state = randomToken();
  savePending(deps.store, { state, verifier, next });
  const redirectUri = deps.origin + CALLBACK_PATH;
  const challenge = await s256(verifier);
  const req = { client: client.data, redirectUri, challenge, state };
  return { kind: "go", url: authorizeUrl(endpoints.authorize, req) };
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

/**
 * `POST /desk/v1/session`, once more after the desk's `Retry-After` when it
 * answers 429: the desk holds a person to one login every 2 s, and a
 * person who signs in again at once must not be told it failed.
 */
async function openWithRetry(deps: SignInDeps, token: string) {
  const first = await openSession(deps.fetch, token);
  const wait = first.ok ? undefined : first.error?.retry_after_s;
  if (first.status !== 429 || wait === undefined) return first;
  if (wait > MAX_LOGIN_WAIT_S) return first;
  const sleep = deps.wait ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  await sleep(wait * 1000);
  return openSession(deps.fetch, token);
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
  const session = await openWithRetry(deps, token);
  if (session.ok) return { kind: "signed-in", next: pending.next };
  const sub = session.error?.error === "not_on_desk" ? session.error.sub : null;
  return sub ? { kind: "not-on-desk", sub } : { kind: "failed" };
}
