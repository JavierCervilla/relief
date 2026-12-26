/**
 * The output of a failing red test, made comparable across runs (design doc RELE-4 §2, §4
 * «Flakies»): `failure_hash` is the sha256 of the normalized output, and three runs must agree.
 *
 * Both functions first keep only the first MAX_OUTPUT_CHARS UTF-16 units of the output and, when
 * they cut, append the line `<truncated>` (the same input always cuts at the same place), then:
 *   1. strip ANSI escapes: CSI (`ESC [ … final`), OSC (`ESC ] … BEL` or `ESC ] … ESC \`) and the
 *      two-byte `ESC <char>` forms;
 *   2. turn `\r\n` and a lone `\r` into `\n`;
 *   3. replace the run's root directory followed by `/` (the checkout path the runner reports,
 *      its trailing slashes ignored) with `<root>/`. No other path is touched: a URL route or a `/regex/` in an assertion
 *      is a value the failure compares, not noise.
 * `normalizeFailureOutput` (what is hashed) then replaces:
 *   4. ISO 8601 date-times (`2026-12-01T10:00:00.123Z`, with a space or a `T`, any offset) and
 *      clock times (`10:00:00`, `9:05:07.5`) with `<time>`;
 *   5. a number with `ns`, `us`, `\u00b5s`, `ms`, `s` or `min` (`12ms`, `1.5 s`) with `<duration>`;
 *   6. on Vitest's `Duration` line, the shares of the time after it (`(import 50%, tests 10%)`), which
 *      are dropped: their values, their order and which ones show up change on every run;
 *   7. the pid that opens a line of Node's own warnings (`(node:7366) ExperimentalWarning: …`) with `<pid>`;
 * and both end by removing trailing spaces, tabs, vertical tabs and form feeds of every line, then
 * the newlines at both ends. `failureExcerpt` (what the human reads) keeps times and durations as
 * they were.
 * Deterministic: a pure function of its input, no clock, no locale. Linear: the output is agent
 * code's and runs through here 3 times per proposal, so every pattern is anchored on a character
 * that starts it and none can rescan a run (trimming is a hand-written scan, not a regex).
 */

import { createHash } from "node:crypto";

import { hasHiddenCodepoint } from "./primitives.js";

const ESC = "\\u001b";
const BEL = "\\u0007";
const ANSI_RE = new RegExp(`${ESC}(?:\\[[0-?]*[ -/]*[@-~]|\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)|[@-Z\\\\-_])`, "g");
const ISO_TIME_RE = /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:[.,]\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g;
const CLOCK_RE = /\b\d{1,2}:\d{2}:\d{2}(?:\.\d+)?\b/g;
const DURATION_RE = /\b\d+(?:\.\d+)?\s?(?:ns|us|\u00b5s|ms|s|min)\b/g;

/** After DURATION_RE: Vitest's whole `Duration` line, so no other percentage is touched. */
const PHASE_SHARES_RE = /^([ \t]*Duration[ \t]+<duration>)[ \t]+\([a-z]+ \d{1,3}%(?:, [a-z]+ \d{1,3}%)*\)$/gm;

/** Only the start of a warning of Node's: any other `(node:N)` is a value the failure compares. */
const WARNING_PID_RE = /^\(node:\d+\)(?= (?:\[[A-Z]+\d+\] )?\w*Warning: )/gm;

/** Runner output beyond this is not normalized nor hashed (1 MiB of UTF-16 units). */
export const MAX_OUTPUT_CHARS = 1024 * 1024;
export const TRUNCATION_MARK = "\n<truncated>";

/** Bytes of excerpt kept on the unit (`red_test.failure_excerpt`, design §2). */
export const EXCERPT_MAX_BYTES = 4096;

const NEWLINE = 10;
/** Space, tab, vertical tab, form feed. */
const isBlank = (code: number): boolean => code === 32 || code === 9 || code === 11 || code === 12;

export const ROOT_MARK = "<root>";

function replaceRoot(text: string, root: string | undefined): string {
  if (root === undefined) return text;
  let end = root.length;
  while (end > 0 && root.charCodeAt(end - 1) === 47) end--;
  return end > 0 ? text.split(`${root.slice(0, end)}/`).join(`${ROOT_MARK}/`) : text;
}

/** Steps shared by the hash and the excerpt: cap, ANSI, line endings, root. */
function cleaned(output: string, root: string | undefined): string {
  const capped = output.length > MAX_OUTPUT_CHARS ? output.slice(0, MAX_OUTPUT_CHARS) + TRUNCATION_MARK : output;
  return replaceRoot(capped.replace(ANSI_RE, "").replaceAll("\r\n", "\n").replaceAll("\r", "\n"), root);
}

/** The last step in one pass: copies the text in slices, skipping the blanks that end a line. */
export function trimLines(text: string): string {
  const parts: string[] = [];
  let copyFrom = 0;
  let lineStart = 0;
  for (let i = 0; i <= text.length; i++) {
    if (i < text.length && text.charCodeAt(i) !== NEWLINE) continue;
    let end = i;
    while (end > lineStart && isBlank(text.charCodeAt(end - 1))) end--;
    if (end < i) {
      parts.push(text.slice(copyFrom, end));
      copyFrom = i;
    }
    lineStart = i + 1;
  }
  parts.push(text.slice(copyFrom));
  const joined = parts.join("");
  let start = 0;
  let stop = joined.length;
  while (start < stop && joined.charCodeAt(start) === NEWLINE) start++;
  while (stop > start && joined.charCodeAt(stop - 1) === NEWLINE) stop--;
  return joined.slice(start, stop);
}

export function normalizeFailureOutput(output: string, root?: string): string {
  return trimLines(
    cleaned(output, root)
      .replace(ISO_TIME_RE, "<time>")
      .replace(CLOCK_RE, "<time>")
      .replace(DURATION_RE, "<duration>")
      .replace(PHASE_SHARES_RE, "$1")
      .replace(WARNING_PID_RE, "(node:<pid>)"),
  );
}

export function failureHash(normalized: string): string {
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

/**
 * What the human reads: the head of the run's own output (steps 1–3 and the trim only, times and
 * durations as printed), at most `maxBytes` (EXCERPT_MAX_BYTES by default) of UTF-8, with every
 * hidden or bidi codepoint replaced by U+FFFD so the excerpt fits the untrusted-text contract (I9).
 */
export function failureExcerpt(output: string, root?: string, maxBytes: number = EXCERPT_MAX_BYTES): string {
  let excerpt = "";
  let bytes = 0;
  for (const ch of trimLines(cleaned(output, root))) {
    const visible = hasHiddenCodepoint(ch) ? "\ufffd" : ch;
    const size = Buffer.byteLength(visible, "utf8");
    if (bytes + size > maxBytes) break;
    excerpt += visible;
    bytes += size;
  }
  return excerpt.length > 0 ? excerpt : "(no output)";
}
