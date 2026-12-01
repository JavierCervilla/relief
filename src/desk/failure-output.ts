/**
 * The output of a failing red test, made comparable across runs (design doc RELE-4 §2, §4
 * «Flakies»): `failure_hash` is the sha256 of the normalized output, and three runs must agree.
 *
 * `normalizeFailureOutput` strips, in this order and nothing else:
 *   1. ANSI escapes: CSI (`ESC [ … final`), OSC (`ESC ] … BEL` or `ESC ] … ESC \`) and the
 *      two-byte `ESC <char>` forms.
 *   2. Carriage returns: `\r\n` and a lone `\r` become `\n`.
 *   3. The run's root directory (`root`, when the runner reports one) followed by `/`: what is
 *      left is the repo-relative path.
 *   4. `file://` prefixes, then every remaining absolute path: POSIX (`/a/b`, not preceded by a
 *      word character, `.`, `~`, `:`, `/` or `-`) and Windows (`C:\a\b`) become `<abs>`.
 *   5. Timestamps: ISO 8601 date-times (`2026-12-01T10:00:00.123Z`, with a space or a `T`, any
 *      offset) and clock times (`10:00:00`, `9:05:07.5`) become `<time>`.
 *   6. Durations: a number with `ns`, `us`, `\u00b5s`, `ms`, `s` or `min` (`12ms`, `1.5 s`)
 *      becomes `<duration>`.
 *   7. Trailing whitespace of every line, and blank lines at both ends.
 * Deterministic: a pure function of its input, no clock, no locale.
 */

import { createHash } from "node:crypto";

import { hasHiddenCodepoint } from "./primitives.js";

const ESC = "\\u001b";
const BEL = "\\u0007";
const ANSI_RE = new RegExp(`${ESC}(?:\\[[0-?]*[ -/]*[@-~]|\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)|[@-Z\\\\-_])`, "g");
const FILE_URL_RE = /file:\/\//g;
const POSIX_ABS_RE = /(?<![\w.~:/-])\/(?:[\w.@+~-]+\/)*[\w.@+~-]+/g;
const WINDOWS_ABS_RE = /\b[A-Za-z]:\\(?:[^\s\\:*?"<>|]+\\)*[^\s\\:*?"<>|]+/g;
const ISO_TIME_RE = /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g;
const CLOCK_RE = /\b\d{1,2}:\d{2}:\d{2}(?:\.\d+)?\b/g;
const DURATION_RE = /\b\d+(?:\.\d+)?\s?(?:ns|us|\u00b5s|ms|s|min)\b/g;

/** Bytes of excerpt kept on the unit (`red_test.failure_excerpt`, design §2). */
export const EXCERPT_MAX_BYTES = 4096;

export function normalizeFailureOutput(output: string, root?: string): string {
  let text = output.replace(ANSI_RE, "").replace(/\r\n?/g, "\n");
  if (root !== undefined && root.length > 1) text = text.split(`${root.replace(/\/+$/, "")}/`).join("");
  return text
    .replace(FILE_URL_RE, "")
    .replace(POSIX_ABS_RE, "<abs>")
    .replace(WINDOWS_ABS_RE, "<abs>")
    .replace(ISO_TIME_RE, "<time>")
    .replace(CLOCK_RE, "<time>")
    .replace(DURATION_RE, "<duration>")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/^\n+|\n+$/g, "");
}

export function failureHash(normalized: string): string {
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

/**
 * The head of the normalized output, at most EXCERPT_MAX_BYTES of UTF-8, with every hidden or
 * bidi codepoint replaced by U+FFFD so the excerpt fits the untrusted-text contract (I9).
 */
export function failureExcerpt(normalized: string): string {
  let excerpt = "";
  let bytes = 0;
  for (const ch of normalized) {
    const visible = hasHiddenCodepoint(ch) ? "\ufffd" : ch;
    const size = Buffer.byteLength(visible, "utf8");
    if (bytes + size > EXCERPT_MAX_BYTES) break;
    excerpt += visible;
    bytes += size;
  }
  return excerpt.length > 0 ? excerpt : "(no output)";
}
