/**
 * One request to the desk's API, on the web's own origin. Every answer is
 * checked against the schema the desk itself answers with (`src/desk/`), so
 * the web and the desk cannot drift apart. A write carries
 * `X-Relevo-Intent`; the browser adds the page's `Origin` on its own, and
 * together they are the CSRF rule a cookie-authenticated write must pass.
 */

import type { z } from "zod";

import { ErrorResponseSchema } from "../../../src/desk/protocol.js";

export type ErrorBody = z.infer<typeof ErrorResponseSchema>;

/** `status` 0 is a request that never got an answer. */
export type Result<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; error: ErrorBody | null };

export type Fetch = typeof fetch;

export interface Request {
  method: "GET" | "POST" | "DELETE";
  path: string;
  bearer?: string;
  /** Sent as JSON; only a write carries one. */
  body?: unknown;
}

function headersOf(req: Request): Record<string, string> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (req.method !== "GET") headers["X-Relevo-Intent"] = "1";
  if (req.bearer !== undefined) headers.Authorization = `Bearer ${req.bearer}`;
  if (req.body !== undefined) headers["Content-Type"] = "application/json";
  return headers;
}

async function readJson(answer: Response): Promise<unknown> {
  return answer.json().catch(() => undefined);
}

/** `schema` is null for an answer with no body (`204`). */
export async function call<T>(
  fetchFn: Fetch,
  req: Request,
  schema: z.ZodType<T> | null,
): Promise<Result<T>> {
  const init = {
    method: req.method,
    headers: headersOf(req),
    credentials: "same-origin" as const,
    ...(req.body === undefined ? {} : { body: JSON.stringify(req.body) }),
  };
  const answer = await fetchFn(req.path, init).catch(() => null);
  if (answer === null) return { ok: false, status: 0, error: null };
  const body = answer.status === 204 ? undefined : await readJson(answer);
  if (!answer.ok) {
    const error = ErrorResponseSchema.safeParse(body);
    const known = error.success ? error.data : null;
    return { ok: false, status: answer.status, error: known };
  }
  const data = schema === null ? { success: true, data: undefined } :
    schema.safeParse(body);
  if (!data.success) return { ok: false, status: answer.status, error: null };
  return { ok: true, status: answer.status, data: data.data as T };
}
