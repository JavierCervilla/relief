/**
 * Building blocks of the `relevo.desk/v1` contract: identifiers, hashes, paths and untrusted text.
 *
 * Everything here fails at the boundary: a value that reaches the store or the judge has already
 * been checked for shape and size. What a schema cannot know (that a command id exists in the repo's
 * list, that a SHA exists in the repo) is checked by the server, and says so where it applies.
 */

import { z } from "zod";

/**
 * Codepoints a human reviewer cannot see or that rewrite what they read. Whole Unicode categories,
 * so the list cannot fall behind: controls (Cc; tab and newline are allowed only where a field says
 * so), format characters (Cf: zero-width marks, bidi overrides, the tag block that carries a whole
 * hidden prompt), private use (Co), lone surrogates (Cs), unassigned and noncharacters (Cn), and the
 * line/paragraph separators (Zl, Zp). Plus the invisible ones that Unicode files as marks or letters:
 * variation selectors (they hide one byte each), Hangul fillers and the other blanks that
 * `security-gate/scripts/check-unicode-safety.mjs` flags. U+FE0F (emoji presentation) stays allowed,
 * as in that gate.
 */
const HIDDEN_CATEGORY_RE = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Cn}\p{Zl}\p{Zp}]/u;
/** Inclusive ranges of the invisibles Unicode files as marks or letters. */
const HIDDEN_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x034f, 0x034f],
  [0x115f, 0x1160],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  [0x2800, 0x2800],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0e],
  [0xffa0, 0xffa0],
  [0xe0100, 0xe01ef],
];
const LINE_BREAKS_RE = /[\t\n]/g;

function isHiddenCodepoint(cp: number): boolean {
  return HIDDEN_RANGES.some(([from, to]) => cp >= from && cp <= to);
}

/** True when `text` contains a codepoint that hides or reorders what a reader sees. */
export function hasHiddenCodepoint(text: string): boolean {
  const visible = text.replace(LINE_BREAKS_RE, "");
  if (HIDDEN_CATEGORY_RE.test(visible)) return true;
  for (const ch of visible) if (isHiddenCodepoint(ch.codePointAt(0) ?? 0)) return true;
  return false;
}

/**
 * Credential shapes that must never travel through the desk (I10, defense in depth: no field is
 * meant for one, but free text could carry a pasted key).
 */
const CREDENTIAL_RE =
  /sk-ant-[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_|glpat-|xox[abpr]-|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}/;

export function looksLikeCredential(text: string): boolean {
  return CREDENTIAL_RE.test(text);
}

function safeText(max: number, multiline: boolean) {
  return z
    .string()
    .min(1)
    .max(max)
    .refine((s) => !hasHiddenCodepoint(s), "contains a hidden or bidi codepoint")
    .refine((s) => multiline || !/[\t\n]/.test(s), "must be a single line")
    .refine((s) => !looksLikeCredential(s), "looks like a credential (I10)");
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
const GLOB_CHARS = /^[A-Za-z0-9._\-/@+*?{},[\]]+$/;

/**
 * A path relative to the repo root that names something inside the work tree: no absolute path, no
 * empty, `.` or `..` segment, nothing under `.git`, and no segment starting with `-` (argument
 * injection once it reaches `git`).
 */
function relative(base: z.ZodString) {
  return base
    .max(300)
    .refine((p) => {
      const segments = p.split("/");
      return segments.every((seg) => seg !== "" && seg !== "." && seg !== ".." && !seg.startsWith("-"));
    }, "relative, with no empty, ., .. or -leading segment")
    .refine((p) => !p.toLowerCase().split("/").includes(".git"), "nothing under .git");
}

/** A file path inside the repo. */
export const RepoPathSchema = relative(z.string().regex(PATH_CHARS, "plain path characters"));

/** Patterns one glob may expand to: the product of its brace groups' alternatives. */
export const MAX_GLOB_EXPANSION = 64;

function braceExpansion(glob: string): number {
  const groups = glob.match(/\{[^}]*\}/g) ?? [];
  return groups.reduce((product, group) => product * group.split(",").length, 1);
}

/**
 * A glob inside the repo (`allowed_paths`, `protected_paths`). `GLOB_CHARS` has no `!`: in most
 * matchers a leading one negates, and one entry would turn a scope into «everything except». Braces
 * are bounded: no nesting, no `..` anywhere (inside braces it is a numeric range, `{1..99999}`), and
 * at most \`MAX_GLOB_EXPANSION\` patterns once expanded, because the judge matches up to 200 globs
 * per proposal.
 */
export const RepoGlobSchema = relative(z.string().regex(GLOB_CHARS, "plain glob characters"))
  .refine((g) => !g.includes(".."), "no .. (a numeric brace range)")
  .refine((g) => !/\{[^}]*\{/.test(g), "no nested braces")
  .refine((g) => braceExpansion(g) <= MAX_GLOB_EXPANSION, "expands to at most 64 patterns");

/**
 * A commit SHA, or a branch name that `git check-ref-format --branch` would accept: no `..`, no
 * segment starting with `.` or ending in `.lock`, no `@{`, not `HEAD`.
 */
export const GitRefSchema = z
  .string()
  .regex(/^(?!-)[A-Za-z0-9._/-]{1,200}$/, "plain ref characters")
  .refine((r) => r.split("/").every((seg) => seg !== "" && !seg.startsWith(".") && !seg.endsWith(".lock")), "a well-formed ref")
  .refine((r) => !r.includes("..") && !r.endsWith(".") && r !== "HEAD" && r !== "@", "a well-formed ref");

/**
 * The name of an entry in the repo's closed command list (`desk.config.json`), never a command: the
 * desk runs the entry it names, so free text here would be a shell injection. Membership in the list
 * is checked by the server (RELE-7), which is the one place that reads the config.
 */
export const CommandIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,40}$/, "a command id from desk.config.json");

/** A pull request on GitHub, the only forge the MVP judges. */
export const PullRequestUrlSchema = z
  .string()
  .regex(
    /^https:\/\/github\.com\/(?![-.])[A-Za-z0-9_.-]{1,100}\/(?![-.])[A-Za-z0-9_.-]{1,100}\/pull\/[1-9]\d{0,9}$/,
    "https://github.com/<owner>/<name>/pull/<n>",
  );
