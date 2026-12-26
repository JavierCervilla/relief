/** The paths of «Requests»: `/requests`, and `/requests/FR-…` for one. */

/** The request `/requests/FR-…` opens; null anywhere else. */
export function requestOf(path: string): string | null {
  return /^\/requests\/([^/]+)$/.exec(path)?.[1] ?? null;
}

export function requestPath(id: string | null): string {
  return id === null ? "/requests" : `/requests/${id}`;
}
