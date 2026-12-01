import { describe, expect, it } from "vitest";

import { UnitSchema } from "../../src/desk/unit.js";
import {
  MAX_OUTPUT_CHARS,
  EXCERPT_MAX_BYTES,
  failureExcerpt,
  failureHash,
  normalizeFailureOutput,
} from "../../src/desk/failure-output.js";
import { growth } from "../support/growth.js";

const norm = (s: string, root?: string): string => normalizeFailureOutput(s, root);

describe("failure output normalization — exactly what is documented, deterministic", () => {
  it.each([
    ["ANSI colour (CSI)", "\u001b[31mFAIL\u001b[39m x", "FAIL x"],
    ["ANSI cursor and OSC hyperlink", "\u001b[2K\u001b]8;;http://x\u0007link\u001b]8;;\u001b\\ ok", "link ok"],
    ["CRLF and lone CR", "a\r\nb\rc", "a\nb\nc"],
    ["the run's root", "/tmp/run-7/tests/a.test.ts:4:2", "<root>/tests/a.test.ts:4:2", "/tmp/run-7"],
    ["the run's root with a trailing slash", "at file:///tmp/run-7/a.ts", "at file://<root>/a.ts", "/tmp/run-7/"],
    ["only the root, not a longer sibling", "/tmp/run-70/a.ts /tmp/run-7/a.ts", "/tmp/run-70/a.ts <root>/a.ts", "/tmp/run-7"],
    ["other absolute paths are kept", "at f (/home/u/node_modules/v/i.js:1:2)", "at f (/home/u/node_modules/v/i.js:1:2)"],
    ["Windows paths are kept", "at C:\\Users\\u\\x.ts:3", "at C:\\Users\\u\\x.ts:3"],
    ["ISO timestamps", "start 2026-12-01T10:00:00.123Z end 2026-12-01 10:00:00+01:00", "start <time> end <time>"],
    ["clock times", "Start at 05:22:28 and 9:05:07.5", "Start at <time> and <time>"],
    ["durations", "(12ms) 1.5 s 3\u00b5s 4us 7ns 2min Duration 464ms", "(<duration>) <duration> <duration> <duration> <duration> <duration> Duration <duration>"],
    ["trailing spaces and blank ends", "\n\nfail   \n  x  \n\n", "fail\n  x"],
  ])("%s", (_what, input, expected, root?: string) => {
    expect(norm(input, root)).toBe(expected);
  });

  it("keeps what tells two failures apart: numbers, relative paths, a fraction, a URL", () => {
    const text = "expected 3/4 to be 5 in src/a.ts:10 see https://example.com/a/b";
    expect(norm(text)).toBe(text);
  });

  it("URL routes and /regex/ literals are values: different ones hash differently", () => {
    const failure = (got: string) => failureHash(norm(`AssertionError: expected '${got}' to be '/units'`, "/tmp/r"));
    expect(failure("/units/x")).not.toBe(failure("/admin/purge"));
    expect(failure("/a+/")).not.toBe(failure("/b+/"));
  });

  it("two runs differing only in noise hash the same; a different assertion does not", () => {
    const a = norm("\u001b[31mFAIL\u001b[0m /tmp/a/t.test.ts 10:00:00 (5ms)\nexpected 1 to be 2", "/tmp/a");
    const b = norm("FAIL /tmp/b/t.test.ts 23:59:59 (812ms)\r\nexpected 1 to be 2", "/tmp/b");
    const c = norm("FAIL /tmp/b/t.test.ts 23:59:59 (812ms)\nexpected 1 to be 3", "/tmp/b");
    expect(failureHash(a)).toBe(failureHash(b));
    expect(failureHash(a)).not.toBe(failureHash(c));
    expect(failureHash(a)).toMatch(/^[0-9a-f]{64}$/);
  });
});

const normalize = (input: string) => () => void normalizeFailureOutput(input, "/tmp/r");

/** Four times the input must cost well under 8 times the time: linear is ~4, quadratic ~16. */
const LINEAR_AT_4X = 8;

describe("failure output normalization — linear on agent-controlled output", () => {
  it("newlines alone grow linearly", () => {
    expect(growth(normalize("\n".repeat(1e5)), normalize("\n".repeat(4e5)))).toBeLessThan(LINEAR_AT_4X);
  });

  // Each input is a long run that a backtracking pattern would rescan from every position: four
  // times the run costs sixteen times the time there, about four here.
  const N = 1.25e4;
  it.each([
    ["newlines between text", (n: number) => `x${"\n".repeat(n)}x`],
    ["blanks before text", (n: number) => `x${" ".repeat(n)}x\n`],
    ["blanks between lines", (n: number) => ` \n`.repeat(n)],
    ["an unterminated CSI", (n: number) => `\u001b[${"0".repeat(n)}`],
    ["an unterminated OSC", (n: number) => `\u001b]${"a".repeat(n)}`],
    ["one long path segment", (n: number) => ` /${"a".repeat(n)}`],
    ["many path starts", (n: number) => " /a".repeat(n)],
    ["a long Windows path", (n: number) => `C:\\${"a\\".repeat(n)}`],
    ["digits", (n: number) => "1".repeat(n)],
    ["dotted digits", (n: number) => "1.".repeat(n)],
    ["clock-like digits", (n: number) => "1:00:00.".repeat(n / 8)],
    ["carriage returns", (n: number) => "\r".repeat(n)],
  ])("%s", (_what, input) => {
    expect(growth(normalize(input(N)), normalize(input(4 * N)))).toBeLessThan(LINEAR_AT_4X);
  });

  it("keeps the first 1 MiB and marks the cut, so outputs differing only past it hash the same", () => {
    const head = "x".repeat(MAX_OUTPUT_CHARS);
    const a = norm(`${head}A`);
    expect(a.endsWith("\n<truncated>")).toBe(true);
    expect(a).toBe(norm(`${head}B`));
    expect(norm(head)).toBe(head);
  });
});

describe("failure excerpt — at most 4 KiB, fit for the untrusted-text contract", () => {
  it("is the run's own output: ANSI and root replaced, times, durations and paths as printed", () => {
    const output = "\u001b[31mFAIL\u001b[0m /tmp/run-1/tests/a.test.ts 10:00:01 (12ms)\r\nexpected '/units/x' to be '/units'  \n";
    expect(failureExcerpt(output, "/tmp/run-1")).toBe(
      "FAIL <root>/tests/a.test.ts 10:00:01 (12ms)\nexpected '/units/x' to be '/units'",
    );
  });

  it("keeps the head within 4096 UTF-8 bytes, also with multibyte characters", () => {
    for (const unit of ["x", "\u00e9", "\u20ac"]) {
      const excerpt = failureExcerpt(unit.repeat(5000));
      expect(Buffer.byteLength(excerpt, "utf8")).toBeLessThanOrEqual(EXCERPT_MAX_BYTES);
      expect(Buffer.byteLength(excerpt, "utf8")).toBeGreaterThan(EXCERPT_MAX_BYTES - 3);
    }
  });

  it("replaces hidden and bidi codepoints, keeps tabs and newlines, never empty", () => {
    const excerpt = failureExcerpt("a\u202eb\u200bc\td\ne\u0000");
    expect(excerpt).toBe("a\ufffdb\ufffdc\td\ne\ufffd");
    expect(UnitSchema.shape.red_test.shape.failure_excerpt.safeParse(excerpt).success).toBe(true);
    expect(failureExcerpt("")).toBe("(no output)");
  });
});
