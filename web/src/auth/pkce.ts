/**
 * PKCE (RFC 7636) for the web's public client: a fresh verifier per login,
 * its S256 challenge, and a state that binds the answer to this browser.
 */

const VERIFIER_BYTES = 32;

/** Bytes as base64url with no padding, as RFC 7636 writes them. */
export function base64url(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** 43 characters from 32 random bytes: a verifier, or a state. */
export function randomToken(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(VERIFIER_BYTES)));
}

/** `BASE64URL(SHA256(verifier))`, the S256 challenge. */
export async function s256(verifier: string): Promise<string> {
  const data = new TextEncoder().encode(verifier);
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", data)));
}
