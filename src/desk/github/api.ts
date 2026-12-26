/**
 * The desk's GitHub REST client (RELE-22): one `fetch` per call, each with its own time limit that
 * aborts the request (not only the wait), every body read under a size cap, and the token only in
 * the `authorization` header of requests to the API, never in an error, a log or a redirect. A
 * response that is not 2xx throws with its status (and «rate limited» when GitHub says so): a
 * credential that is wrong, too narrow or out of quota is never read as «there is nothing».
 */

/**
 * The most one call may take, its body included; past it the request is aborted. A paged listing
 * gets this once for all its pages (`deadline`), not once per page.
 */
export const GITHUB_CALL_MS = 10_000;
/** The most a JSON answer of the API may weigh (a page of 100 workflow runs is far below). */
export const MAX_JSON_BYTES = 8 * 1024 * 1024;

const API = "https://api.github.com";

export class GithubError extends Error {}

export interface GithubOptions {
  /** From the environment only (`RELEVO_GITHUB_TOKEN`); never logged. */
  token: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** GitHub's own owner and repo names: no `/`, no `..`, nothing that changes the API path. */
const NAME = /^(?![-.])[A-Za-z0-9_.-]{1,100}$/;

/** `/repos/<owner>/<name>` of an `owner/name`, or null when it is not one. */
export function repoPathOrNull(repo: string): string | null {
  const parts = repo.split("/");
  if (parts.length !== 2 || !parts.every((p) => NAME.test(p))) return null;
  return `/repos/${parts[0] ?? ""}/${parts[1] ?? ""}`;
}

export function repoPath(repo: string): string {
  const path = repoPathOrNull(repo);
  if (path === null) throw new GithubError("github: not an owner/name repo");
  return path;
}

/** GitHub says the call was refused for its rate limit, not for what it asked. */
export const rateLimited = (res: Response): boolean => res.status === 429 ||
  (res.status === 403 && (res.headers.get("x-ratelimit-remaining") === "0" || res.headers.has("retry-after")));

/** A status that is not 2xx, as an error that names the call and never the token. */
export function refusal(res: Response, what: string): GithubError {
  const limited = rateLimited(res);
  return new GithubError(`github: ${what}: HTTP ${res.status}${limited ? " (rate limited)" : ""}`);
}

/** Drops a body that will not be read; not awaited, so a stalled body never holds the call. */
export function discard(res: Response): void {
  res.body?.cancel().catch(() => undefined);
}

/** The body, or null when it is (or says it is) over `max` bytes: the rest is never read. */
export async function readCapped(res: Response, max: number): Promise<Uint8Array | null> {
  if (Number(res.headers.get("content-length") ?? 0) > max) {
    discard(res);
    return null;
  }
  if (res.body === null) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    size += value.byteLength;
    if (size > max) {
      reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
}

export class GithubApi {
  readonly #token: string;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;

  constructor(options: GithubOptions) {
    this.#token = options.token;
    this.#fetch = options.fetch ?? fetch;
    this.#timeoutMs = options.timeoutMs ?? GITHUB_CALL_MS;
  }

  /** A signal that fires once one call's time is spent: one deadline for several calls. */
  deadline(): AbortSignal {
    return AbortSignal.timeout(this.#timeoutMs);
  }

  /**
   * One request to an API path, any status, aborted when `signal` fires (by default, its own time
   * limit). Redirects are not followed: the token never leaves the API.
   */
  get(path: string, signal: AbortSignal = this.deadline()): Promise<Response> {
    const headers: Record<string, string> = {
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "relevo-desk",
      authorization: `Bearer ${this.#token}`,
    };
    return this.#fetch(`${API}${path}`, { headers, redirect: "manual", signal });
  }

  /** A POST with no body to an API path, under its own time limit; the answer is not read. */
  async post(path: string): Promise<Response> {
    const res = await this.#fetch(`${API}${path}`, {
      method: "POST",
      headers: {
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "relevo-desk",
        authorization: `Bearer ${this.#token}`,
      },
      redirect: "manual",
      signal: this.deadline(),
    });
    discard(res);
    return res;
  }

  /** A PUT of a JSON body to an API path, under its own time limit; the caller reads the answer. */
  put(path: string, body: unknown): Promise<Response> {
    return this.#fetch(`${API}${path}`, {
      method: "PUT",
      headers: {
        accept: "application/vnd.github+json",
        "content-type": "application/json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "relevo-desk",
        authorization: `Bearer ${this.#token}`,
      },
      body: JSON.stringify(body),
      redirect: "manual",
      signal: this.deadline(),
    });
  }

  /** The JSON of a 2xx answer of at most `max` bytes; anything else throws. */
  async json(res: Response, what: string, max = MAX_JSON_BYTES): Promise<unknown> {
    if (!res.ok) {
      discard(res);
      throw refusal(res, what);
    }
    const body = await readCapped(res, max);
    if (body === null) throw new GithubError(`github: ${what}: the answer is too large`);
    try {
      return JSON.parse(Buffer.from(body).toString("utf8")) as unknown;
    } catch {
      throw new GithubError(`github: ${what}: the answer is not JSON`);
    }
  }
}
