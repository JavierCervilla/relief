import { describe, expect, it } from "vitest";

import { UnitSchema } from "../../src/desk/unit.js";
import {
  EXCERPT_MAX_BYTES,
  failureExcerpt,
  failureHash,
  normalizeFailureOutput,
} from "../../src/desk/failure-output.js";

const norm = (s: string, root?: string): string => normalizeFailureOutput(s, root);

describe("failure output normalization — exactly what is documented, deterministic", () => {
  it.each([
    ["ANSI colour (CSI)", "\u001b[31mFAIL\u001b[39m x", "FAIL x"],
    ["ANSI cursor and OSC hyperlink", "\u001b[2K\u001b]8;;http://x\u0007link\u001b]8;;\u001b\\ ok", "link ok"],
    ["CRLF and lone CR", "a\r\nb\rc", "a\nb\nc"],
    ["the run's root", "/tmp/run-7/tests/a.test.ts:4:2", "tests/a.test.ts:4:2", "/tmp/run-7"],
    ["the run's root with a trailing slash", "/tmp/run-7/tests/a.test.ts", "tests/a.test.ts", "/tmp/run-7/"],
    ["other absolute paths", "at f (/home/u/node_modules/v/i.js:1:2)", "at f (<abs>:1:2)"],
    ["file:// URLs", "at file:///home/u/x.js:3", "at <abs>:3"],
    ["Windows paths", "at C:\\Users\\u\\x.ts:3", "at <abs>:3"],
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

  it("two runs differing only in noise hash the same; a different assertion does not", () => {
    const a = norm("\u001b[31mFAIL\u001b[0m /tmp/a/t.test.ts 10:00:00 (5ms)\nexpected 1 to be 2", "/tmp/a");
    const b = norm("FAIL /tmp/b/t.test.ts 23:59:59 (812ms)\r\nexpected 1 to be 2", "/tmp/b");
    const c = norm("FAIL /tmp/b/t.test.ts 23:59:59 (812ms)\nexpected 1 to be 3", "/tmp/b");
    expect(failureHash(a)).toBe(failureHash(b));
    expect(failureHash(a)).not.toBe(failureHash(c));
    expect(failureHash(a)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("failure excerpt — at most 4 KiB, fit for the untrusted-text contract", () => {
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
