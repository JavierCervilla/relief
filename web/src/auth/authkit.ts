/**
 * The issuer side of the web's login (RELE-41): the web is a public OAuth
 * client (PKCE S256, no secret) of the issuer the desk names, as Parley's
 * page is. The issuer hosts the email step; the web only sends the browser
 * there and trades the code it brings back for an access token.
 */

import { z } from "zod";

import type { LoginClient } from "../api/client.js";

export interface Endpoints {
  authorize: string;
  token: string;
}

type Fetch = typeof fetch;

const MetadataSchema = z.object({
  authorization_endpoint: z.url(),
  token_endpoint: z.url(),
});
const TokenSchema = z.object({ access_token: z.string().min(1).max(8192) });

/**
 * The issuer's endpoints, from its metadata. Both must be on the issuer's
 * origin: the page's CSP lets it reach that origin and no other.
 */
export async function discover(
  issuer: string,
  fetchFn: Fetch,
): Promise<Endpoints | null> {
  const base = issuer.replace(/\/+$/, "");
  const url = `${base}/.well-known/oauth-authorization-server`;
  const answer = await fetchFn(url).catch(() => null);
  if (answer === null || !answer.ok) return null;
  const parsed = MetadataSchema.safeParse(await answer.json().catch(() => 0));
  if (!parsed.success) return null;
  const origin = new URL(issuer).origin;
  const { authorization_endpoint: authorize, token_endpoint: token } =
    parsed.data;
  const same = [authorize, token].every((u) => new URL(u).origin === origin);
  return same ? { authorize, token } : null;
}

export interface AuthorizeRequest {
  client: LoginClient;
  redirectUri: string;
  challenge: string;
  state: string;
}

/** Where to send the browser to sign in. */
export function authorizeUrl(endpoint: string, req: AuthorizeRequest): string {
  const url = new URL(endpoint);
  const params = {
    response_type: "code",
    client_id: req.client.client_id,
    redirect_uri: req.redirectUri,
    code_challenge: req.challenge,
    code_challenge_method: "S256",
    state: req.state,
    resource: req.client.resource,
    scope: "openid",
  };
  for (const [name, value] of Object.entries(params)) {
    url.searchParams.set(name, value);
  }
  return url.href;
}

export interface CodeExchange {
  client: LoginClient;
  redirectUri: string;
  code: string;
  verifier: string;
}

/** The access token for `code`, or null when the issuer refuses it. */
export async function exchangeCode(
  endpoint: string,
  req: CodeExchange,
  fetchFn: Fetch,
): Promise<string | null> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: req.code,
    redirect_uri: req.redirectUri,
    client_id: req.client.client_id,
    code_verifier: req.verifier,
    resource: req.client.resource,
  });
  const init = { method: "POST", body, credentials: "omit" as const };
  const answer = await fetchFn(endpoint, init).catch(() => null);
  if (answer === null || !answer.ok) return null;
  const parsed = TokenSchema.safeParse(await answer.json().catch(() => 0));
  return parsed.success ? parsed.data.access_token : null;
}
