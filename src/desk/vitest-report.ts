/**
 * How a `test_id` meets vitest (checked against vitest 5.1.2 by tests/integration/): the id is the
 * case path joined by " > " (describe titles, outermost first, then the case title), which is the
 * string vitest's `-t` matches. `-t` is a regex searched anywhere in that string, so the desk never
 * passes the id raw: it passes `^<id with every regex metacharacter escaped>$`, which selects that
 * one case and not «case one more» next to «case one».
 */

import { z } from "zod";

import type { CaseResult, CaseStatus, RunResult } from "./ports.js";

// `-` and `/` stay as they are: outside a class they mean themselves, and escaping them is a
// syntax error under the `u` flag.
const REGEX_META = /[.*+?^${}()|[\]\\]/g;

/** The `-t` argument for a test id: anchored at both ends, metacharacters escaped. */
export function testIdPattern(testId: string): string {
  return `^${testId.replace(REGEX_META, "\\$&")}$`;
}

const AssertionSchema = z.object({
  ancestorTitles: z.array(z.string()),
  title: z.string(),
  status: z.string(),
});

const ReportSchema = z.object({
  testResults: z.array(
    z.object({
      status: z.string(),
      message: z.string().optional(),
      assertionResults: z.array(AssertionSchema),
    }),
  ),
});

/** vitest's `pending`, `todo`, `skipped` and anything new: not run. */
function statusOf(status: string): CaseStatus {
  if (status === "passed" || status === "failed") return status;
  return "skipped";
}

/**
 * The per-case part of a RunResult from vitest's JSON report (`--reporter=json`). A file that
 * failed with a message failed outside its cases (it did not load, or a hook threw): that is a
 * load error. A report that does not parse is one too: no evidence is no red.
 */
export function parseVitestJson(report: unknown): Pick<RunResult, "loadError" | "cases"> {
  const parsed = ReportSchema.safeParse(report);
  if (!parsed.success) return { loadError: true, cases: [] };
  const files = parsed.data.testResults;
  const loadError = files.some((f) => f.status === "failed" && (f.message ?? "") !== "");
  const cases: CaseResult[] = files.flatMap((f) =>
    f.assertionResults.map((a) => ({ ancestorTitles: a.ancestorTitles, title: a.title, status: statusOf(a.status) })),
  );
  return { loadError, cases };
}
