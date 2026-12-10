/** The inbox's paths (RELE-44): `/inbox`, and `/inbox/U-…` for one unit. */

/** The unit `/inbox/U-…` opens; null on `/inbox` and anywhere else. */
export function inboxUnitOf(path: string): string | null {
  const match = /^\/inbox\/([^/]+)$/.exec(path);
  return match === null ? null : (match[1] as string);
}

/** Where a unit opens; `/inbox` when there is none. */
export function inboxPath(id: string | null): string {
  return id === null ? "/inbox" : `/inbox/${id}`;
}
