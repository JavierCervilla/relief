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
      name: z.string(),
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

/** vitest names a file by its absolute path; the desk names it relative to the checkout. */
function relativeTo(root: string, name: string): string {
  let end = root.length;
  while (end > 0 && root.charCodeAt(end - 1) === 47) end--;
  const prefix = `${root.slice(0, end)}/`;
  return name.startsWith(prefix) ? name.slice(prefix.length) : name;
}

/**
 * The per-case part of a RunResult from vitest's JSON report (`--reporter=json`), each case with
 * its file relative to `root`. A file that failed with a message failed outside its cases (it did
 * not load, or a hook threw): that is a load error. A report that does not parse is one too: no
 * evidence is no red.
 */
export function parseVitestJson(report: unknown, root: string): Pick<RunResult, "loadError" | "cases"> {
  const parsed = ReportSchema.safeParse(report);
  if (!parsed.success) return { loadError: true, cases: [] };
  const files = parsed.data.testResults;
  const loadError = files.some((f) => f.status === "failed" && (f.message ?? "") !== "");
  const cases: CaseResult[] = files.flatMap((f) =>
    f.assertionResults.map((a) => ({
      file: relativeTo(root, f.name),
      ancestorTitles: a.ancestorTitles,
      title: a.title,
      status: statusOf(a.status),
    })),
  );
  return { loadError, cases };
}
