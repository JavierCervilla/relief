/**
 * Building blocks of the `relevo.desk/v1` contract: identifiers, hashes, paths and untrusted text.
 *
 * Everything here fails at the boundary. A value that reaches the store or the judge has already
 * been checked for shape and size, so neither of them has to re-validate it.
 */

import { z } from "zod";

/**
 * Codepoints a human reviewer cannot see or that rewrite what they read: C0/C1 controls (tab and
 * newline are allowed only where a field says so), zero-width marks, bidi overrides, U+2028/U+2029
 * and the Unicode tag block, which carries a whole hidden prompt through a visible string.
 */
const HIDDEN = String.raw`\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\u{e0000}-\u{e007f}`;
const HIDDEN_RE = new RegExp(`[${HIDDEN}]`, "u");
const NEWLINE_RE = /[\t\n]/;

/** True when `text` contains a codepoint that hides or reorders what a reader sees. */
export function hasHiddenCodepoint(text: string): boolean {
  return HIDDEN_RE.test(text);
}

function safeText(max: number, multiline: boolean) {
  return z
    .string()
    .min(1)
    .max(max)
    .refine((s) => !hasHiddenCodepoint(s), "contains a hidden or bidi codepoint")
    .refine((s) => multiline || !NEWLINE_RE.test(s), "must be a single line");
}

/** Single-line text written by an agent. Rendered as plain text, never as markup (I9). */
export const untrustedLine = (max: number) => safeText(max, false);
/** Multi-line text written by an agent. Fenced with a nonce on every response (I9). */
export const untrustedBlock = (max: number) => safeText(max, true);

export const KIB = 1024;

export const Timestamp = z.iso.datetime();
export const Sha1Hex = z.string().regex(/^[0-9a-f]{40}$/, "a full 40-char git SHA");
export const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/, "a sha256 hex digest");

/**
 * `owner/name`. No segment may start with `-` (argument injection once it reaches `git` or `gh`)
 * or be `.`/`..` (path traversal).
 */
export const RepoSchema = z
  .string()
  .regex(/^(?![-.])[A-Za-z0-9_.-]{1,100}\/(?![-.])[A-Za-z0-9_.-]{1,100}$/, "owner/name")
  .refine((r) => !r.split("/").some((seg) => seg === "." || seg === ".."), "no . or .. segment");

/** A GitHub login: what the judge compares with the PR author (J1). */
export const HandleSchema = z
  .string()
  .regex(/^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/, "a GitHub login");

export const UnitIdSchema = z.string().regex(/^U-[a-z0-9][a-z0-9-]{0,60}-\d{4,6}$/, "U-<repo>-NNNN");
export const LeaseIdSchema = z.string().regex(/^L-[0-9A-Za-z]{8,40}$/, "L-<id>");
export const SubmissionIdSchema = z.string().regex(/^S-[0-9A-Za-z]{8,40}$/, "S-<id>");

/** Self-declared: counted, never verified nor shown as fact (design §6). */
export const IdentitySchema = z
  .object({
    handle: HandleSchema,
    model: untrustedLine(100),
    harness: untrustedLine(100),
  })
  .strict();

const PATH_CHARS = /^[A-Za-z0-9._\-/@+]+$/;
const GLOB_CHARS = /^[A-Za-z0-9._\-/@+*?{},[\]!]+$/;

function relative(base: z.ZodString) {
  return base
    .max(300)
    .refine((p) => !p.startsWith("/"), "relative to the repo root")
    .refine((p) => !p.split("/").includes(".."), "no .. segment")
    .refine((p) => !p.split("/").some((seg) => seg.startsWith("-")), "no segment starting with -");
}

/** A file path inside the repo. */
export const RepoPathSchema = relative(z.string().regex(PATH_CHARS, "plain path characters"));
/** A glob inside the repo (`allowed_paths`, `protected_paths`). */
export const RepoGlobSchema = relative(z.string().regex(GLOB_CHARS, "plain glob characters"));

/** A pull request on GitHub, the only forge the MVP judges. */
export const PullRequestUrlSchema = z
  .string()
  .regex(
    /^https:\/\/github\.com\/(?![-.])[A-Za-z0-9_.-]{1,100}\/(?![-.])[A-Za-z0-9_.-]{1,100}\/pull\/[1-9]\d{0,9}$/,
    "https://github.com/<owner>/<name>/pull/<n>",
  );
