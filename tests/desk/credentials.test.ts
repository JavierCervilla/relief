/**
 * I10, round 3 of RELE-9 (seguridad, adversary H4): the shapes of credentials the contract refuses
 * in any field. The samples are assembled at run time so no secret scanner reads a whole one here.
 */

import { describe, expect, it } from "vitest";

import { looksLikeCredential } from "../../src/desk/primitives.js";
import { LINEAR_AT_4X, growth } from "../support/growth.js";

const join = (...parts: string[]) => parts.join("");
const B64 = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-Ab";

describe("credential shapes", () => {
  it.each([
    ["a desk token", join("rlv_", B64, "xyz")],
    ["a desk token with an upper-case prefix", join("RLV_", B64, "xyz")],
    ["a desk token glued to a word", join("TOKEN", "rlv_", B64, "xyz")],
    ["a desk token after an escaped newline", join("agent token\\n", "rlv_", B64, "xyz")],
    ["a PEM private key", join("-----BEGIN ", "RSA PRIVATE", " KEY-----\nMIIE")],
    ["an OpenSSH private key", join("-----BEGIN ", "OPENSSH PRIVATE", " KEY-----")],
    ["a PGP private key block", join("-----BEGIN ", "PGP PRIVATE", " KEY BLOCK-----")],
    ["an AWS secret key in JSON", join('{"aws_secret', '_access_key": "', 'wJalrXUtnFEMI"}')],
    ["a Stripe test key", join("sk_", "test_", "4eC39HqLyjWDarjtT1zdp7dc")],
    ["a JWT", join("ey", "JhbGciOiJIUzI1NiJ9", ".", "ey", "JzdWIiOiIxMjM0In0", ".", "c2lnbmF0dXJl")],
    ["a password in a URL", join("git clone https://", "alice:hunter2", "@example.com/repo")],
    ["a Stripe live key", join("sk_", "live_", "4eC39HqLyjWDarjtT1zdp7dc")],
    ["a Stripe restricted key", join("rk_", "live_", "4eC39HqLyjWDarjtT1zdp7dc")],
    ["an npm token", join("npm_", "a".repeat(36))],
    ["a Slack webhook", join("https://hooks.", "slack.com/services/", "T000/B000/xxx")],
    ["a Google OAuth token", join("ya29", ".", "a0AfH6SMBx".repeat(3))],
    ["an AWS secret key assignment", join("aws_secret", "_access_key = ", "wJalrXUtnFEMI")],
    ["an AWS secret key assignment, upper case", join("AWS_SECRET", "_ACCESS_KEY: ", "x")],
  ])("%s is refused", (_what, text) => {
    expect(looksLikeCredential(text)).toBe(true);
  });

  it.each([
    "task-runner-prefixed-steps",
    "desk-sk-something-long-enough-here",
    "redacts-sk-prefixed-tokens-in-logs",
    "see https://example.com/a:b and user@example.com",
    "the eyJ prefix alone is not a JWT",
    "rlv_ short",
    "BEGIN PUBLIC KEY",
    "npm_config_cache",
  ])("%s is not a credential", (text) => {
    expect(looksLikeCredential(text)).toBe(false);
  });

  it("the unbounded shapes stay linear on long hostile text", () => {
    const text = (n: number) => `${"a".repeat(n)}://${"b".repeat(n)}:${"c".repeat(n)}`;
    expect(growth(() => looksLikeCredential(text(2e4)), () => looksLikeCredential(text(8e4)))).toBeLessThan(LINEAR_AT_4X);
  });
});
