/**
 * Building blocks of the `relevo.desk/v1` contract: identifiers, hashes, paths and untrusted text.
 *
 * Everything here fails at the boundary: a value that reaches the store or the judge has already
 * been checked for shape and size. What a schema cannot know (that a command id exists in the repo's
 * list, that a SHA exists in the repo) is checked by the server, and says so where it applies.
 */

import { z } from "zod";

import { canNameGitDir, tokenize } from "./glob-match.js";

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
const CREDENTIAL_RE = new RegExp(
  // Left boundary: «task-runner-…» or «desk-…» is a word, not a key. Only a letter or digit counts
  // as part of a word, so `TOKEN_sk-ant-…` and `x-sk-ant-…` are still caught.
  String.raw`(?<![A-Za-z0-9])(?:` +
    [
      String.raw`sk-ant-[A-Za-z0-9_-]{8,}`,
      // The generic prefix also needs no hyphen before it: «redacts-sk-prefixed-tokens» is a slug.
      String.raw`(?<!-)sk-[A-Za-z0-9_-]{20,}`,
      String.raw`gh[pousr]_[A-Za-z0-9]{20,}`,
      String.raw`github_pat_`,
      String.raw`glpat-`,
      String.raw`xox[abpr]-`,
      String.raw`AKIA[0-9A-Z]{16}`,
      String.raw`AIza[0-9A-Za-z_-]{35}`,
      String.raw`hf_[A-Za-z0-9]{30,}`,
      String.raw`xai-[A-Za-z0-9]{20,}`,
      String.raw`gsk_[A-Za-z0-9]{20,}`,
      String.raw`[sr]k_(?:live|test)_[A-Za-z0-9]{10,}`,
      String.raw`npm_[A-Za-z0-9]{36}`,
      String.raw`ya29\.[A-Za-z0-9_-]{20,}`,
      // A JWT: two base64url JSON segments (`{"` encodes as `eyJ`) and a signature.
      String.raw`eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*`,
    ].join("|") +
    ")",
);

/**
 * Shapes distinctive enough to need no left boundary, matched in any case: a letter right before
 * them (`TOKEN<token>`, an escaped `\n<token>`) must not hide them.
 */
const UNBOUNDED_CREDENTIAL_RE = new RegExp(
  [
    // The desk's own bearer token (RELE-9): pasted into a release, it would authenticate as you.
    String.raw`rlv_[a-z0-9_-]{40,}`,
    String.raw`-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----`,
    // A password in a URL (`scheme://user:pass@host`). No scheme part: a long run of letters
    // before it would make the pattern rescan from every position.
    String.raw`://[^\s/@:]+:[^\s/@]+@`,
    String.raw`hooks\.slack\.com/services/`,
    // `aws_secret_access_key = …` in a config file, `"aws_secret_access_key": "…"` in JSON.
    String.raw`aws_secret_access_key"?\s*[=:]`,
  ].join("|"),
  "i",
);

export function looksLikeCredential(text: string): boolean {
  return CREDENTIAL_RE.test(text) || UNBOUNDED_CREDENTIAL_RE.test(text);
}

/** What a presented desk token may look like before it is even hashed (`rlv_` + 43 of base64url). */
export const TokenFormatSchema = z.string().regex(/^rlv_[A-Za-z0-9_-]{43}$/);

const NO_CREDENTIAL = [(s: string) => !looksLikeCredential(s), "looks like a credential (I10)"] as const;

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
/**
 * Multi-line text written by an agent. It reaches another agent's model only fenced with a nonce
 * (I9): the MCP tools fence it (RELE-10), and until they ship the HTTP API sends it to agent tokens
 * as null (`src/http/agent-view.ts`).
 */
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
  .refine((r) => !r.split("/").some((seg) => seg === "." || seg === ".."), "no . or .. segment")
  .refine(...NO_CREDENTIAL);

/**
 * A handle: the name a token carries (an agent, adversary or proposer of Relevo, RELE-54) or a person
 * has on the desk. Same form as a GitHub login, lower-cased by the store, but it is never compared with
 * a GitHub account: every agent can share one.
 */
export const HandleSchema = z
  .string()
  .regex(/^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/, "a handle: letters, digits, single hyphens, 1-39 characters");

export const UnitIdSchema = z.string().regex(/^U-[a-z0-9][a-z0-9-]{0,60}-\d{4,6}$/, "U-<repo>-NNNN");
export const LeaseIdSchema = z.string().regex(/^L-[0-9A-Za-z]{8,40}$/, "L-<id>");
export const SubmissionIdSchema = z.string().regex(/^S-[0-9A-Za-z]{8,40}$/, "S-<id>");

/** Self-declared: counted, never verified nor shown as fact (design §6). */
/**
 * A model or harness name an agent declares (`claude-opus-4`, `claude-code/2.1`). An identifier, not
 * prose: no spaces, so it cannot carry a sentence to the next agent that reads it (adversary H5;
 * other agents see it in `failed_attempts`, unfenced).
 */
export const AgentLabelSchema = z
  .string()
  .max(100)
  // A model or harness name, optionally `/version` and `@date`: `claude-code/2.1.0`,
  // `gpt-5@2026-01-01`. Other agents read these labels in failed_attempts, so no `:` — a URL or a
  // `user@host:/path` there is a «go read this» the desk promises never to hand out (design §7).
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9._-]+)?(?:@[A-Za-z0-9._-]+)?$/, "a model or harness name")
  .refine(...NO_CREDENTIAL);

export const IdentitySchema = z
  .object({
    handle: HandleSchema,
    model: AgentLabelSchema,
    harness: AgentLabelSchema,
  })
  .strict();

const PATH_CHARS = /^[A-Za-z0-9._\-/@+]+$/;
const GLOB_CHARS = /^[A-Za-z0-9._\-/@+*?{},[\]]+$/;

/**
 * A path relative to the repo root that names something inside the work tree: no absolute path, no
 * empty, `.` or `..` segment, nothing under `.git`, and no segment starting with `-` (argument
 * injection once it reaches `git`).
 */
function isInsideWorkTree(path: string): boolean {
  return path
    .split("/")
    .every((seg) => seg !== "" && seg !== "." && seg !== ".." && !seg.startsWith("-") && !isGitDirName(seg));
}

const INSIDE_WORK_TREE = "relative, inside the work tree: no empty, ., .., -leading or .git segment";

/** `.git`, in any case and with the trailing dots Windows drops (`.git.` is `.git` on NTFS). */
export function isGitDirName(segment: string): boolean {
  return segment.toLowerCase().replace(/\.+$/, "") === ".git";
}

/** The longest repo path a unit names. */
export const MAX_REPO_PATH = 300;

/** A file path inside the repo. */
export const RepoPathSchema = z
  .string()
  .max(MAX_REPO_PATH)
  .regex(PATH_CHARS, "plain path characters")
  .refine(isInsideWorkTree, INSIDE_WORK_TREE)
  .refine(...NO_CREDENTIAL);

/** Patterns one glob may expand to: the product of its brace groups' alternatives. */
export const MAX_GLOB_EXPANSION = 64;

/**
 * The alternative count of each brace group, read by one left-to-right scan, or null when braces
 * nest or do not balance. Counting and expanding share this reading: a count that parses braces
 * differently from the expander undercounts (`{x{y}a,b}` counts 1, expands to 2, and 2^k when
 * repeated), which was a CPU hang.
 */
function braceGroups(glob: string): number[] | null {
  const counts: number[] = [];
  let open = false;
  for (const ch of glob) {
    // A nested `{` restarts the group and leaves a stray `}` behind, so the balance check below
    // refuses nesting too: one rule, no second reading.
    if (ch === "{") {
      open = true;
      counts.push(1);
    } else if (ch === "}") {
      if (!open) return null;
      open = false;
    } else if (ch === "," && open) counts[counts.length - 1] = (counts.at(-1) ?? 1) + 1;
  }
  return open ? null : counts;
}

function braceExpansion(glob: string): number {
  const groups = braceGroups(glob);
  return groups === null ? Infinity : groups.reduce((product, n) => product * n, 1);
}

function expandBraces(glob: string): string[] {
  const group = /\{([^{}]*)\}/.exec(glob);
  if (group === null) return [glob];
  const head = glob.slice(0, group.index);
  const tail = glob.slice(group.index + group[0].length);
  return (group[1] ?? "").split(",").flatMap((alt) => expandBraces(head + alt + tail));
}

/**
 * The patterns a glob stands for, braces expanded over the WHOLE glob (a group may span a `/`:
 * `{.git/hooks,src}/*`). Empty when the product is over the cap, so no caller ever pays for an
 * expansion the cap refuses: Zod runs every refine even after one has failed.
 */
function expansions(glob: string): string[] {
  return braceExpansion(glob) <= MAX_GLOB_EXPANSION ? expandBraces(glob) : [];
}

/**
 * Whether one segment of an expanded glob can match the `.git` directory (`.git*`, `.gi?`,
 * `[.]git`, `.git.?`), or has a malformed class. A segment that starts with `*` or `?` cannot match,
 * because the judge's matcher must not let a wildcard match a leading dot (`dot: false`, RELE-11);
 * `**` stays allowed.
 */
function segmentIsUnsafe(segment: string): boolean {
  const tokens = tokenize(segment);
  if (tokens === null) return true;
  if (segment.startsWith("*") || segment.startsWith("?")) return false;
  return canNameGitDir(tokens);
}

function isSafePattern(pattern: string): boolean {
  return isInsideWorkTree(pattern) && !pattern.split("/").some(segmentIsUnsafe);
}

/**
 * Stars one segment of an expanded glob may carry when it is new (RELE-52).
 * Every check and matcher of a glob is linear today; the cap keeps it so
 * whatever matcher reads the glob next, since each `*` in a segment is a
 * place a backtracking matcher can split the name. `**` counts as two.
 */
export const MAX_GLOB_STARS_PER_SEGMENT = 5;

const starsOf = (segment: string): number => segment.split("*").length - 1;

/** Counted after the braces expand: `**{/,}****` is one six-star segment. */
const starsWithinCap = (glob: string): boolean =>
  expansions(glob).every((pattern) =>
    pattern.split("/").every((s) => starsOf(s) <= MAX_GLOB_STARS_PER_SEGMENT),
  );

/**
 * A glob inside the repo (`allowed_paths`, `protected_paths`). `GLOB_CHARS` has no `!`: in most
 * matchers a leading one negates, and one entry would turn a scope into «everything except». Braces
 * are bounded: no nesting, no `..` anywhere (inside braces it is a numeric range, `{1..99999}`), and
 * at most `MAX_GLOB_EXPANSION` patterns once expanded, because the judge matches up to 200 globs
 * per proposal. Every expanded pattern must be a path inside the work tree with well-formed
 * classes: `{,src}/x` (absolute), `{-rf,src}` and `{.git/hooks,src}/*` are refused.
 * The rule of a glob already stored (a unit, `desk.config.json`): a new one
 * also passes `ProposalGlobSchema`.
 */
export const RepoGlobSchema = z
  .string()
  .max(300)
  .regex(GLOB_CHARS, "plain glob characters")
  .refine((g) => !g.includes(".."), "no .. (a numeric brace range)")
  .refine((g) => braceGroups(g) !== null, "balanced braces, none nested")
  .refine((g) => braceExpansion(g) <= MAX_GLOB_EXPANSION, "expands to at most 64 patterns")
  .refine((g) => expansions(g).every(isSafePattern), `${INSIDE_WORK_TREE}, well-formed classes`)
  .refine(...NO_CREDENTIAL);

/**
 * A glob a proposer sends (RELE-52): a repo glob whose segments carry at
 * most `MAX_GLOB_STARS_PER_SEGMENT` stars. Only new input is capped: a unit
 * stored before the cap must still read and publish.
 */
export const ProposalGlobSchema = RepoGlobSchema.refine(starsWithinCap, {
  message: `at most ${MAX_GLOB_STARS_PER_SEGMENT} stars per segment`,
});

/**
 * A commit SHA, or a branch name that `git check-ref-format --branch` would accept: no `..`, no
 * segment starting with `.` or ending in `.lock`, no `@{`, not `HEAD`.
 */
export const GitRefSchema = z
  .string()
  .regex(/^(?!-)[A-Za-z0-9._/-]{1,200}$/, "plain ref characters")
  .refine((r) => r.split("/").every((seg) => seg !== "" && !seg.startsWith(".") && !seg.endsWith(".lock")), "a well-formed ref")
  .refine((r) => !r.includes("..") && !r.endsWith(".") && r !== "HEAD" && r !== "@", "a well-formed ref")
  .refine(...NO_CREDENTIAL);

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
  )
  .refine(...NO_CREDENTIAL);
