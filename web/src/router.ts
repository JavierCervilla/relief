/**
 * The web's routes are plain paths on the desk's origin; the desk answers
 * each with the index, so a shared link opens where it points.
 */

import { useEffect, useState } from "preact/hooks";

const CHANGE = "relevo:navigate";

export function navigate(path: string, replace = false): void {
  if (replace) history.replaceState(null, "", path);
  else history.pushState(null, "", path);
  window.dispatchEvent(new Event(CHANGE));
}

/** The current path, kept in sync with the history. */
export function usePath(): string {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const sync = () => setPath(location.pathname);
    window.addEventListener("popstate", sync);
    window.addEventListener(CHANGE, sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener(CHANGE, sync);
    };
  }, []);
  return path;
}

/**
 * Whether the web should handle a click on one of its links itself: only a
 * plain left click. A modified or middle click opens a tab, as a link does.
 */
export function plainClick(e: Pick<MouseEvent,
  "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">): boolean {
  const modified = e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;
  return e.button === 0 && !modified;
}

/** «Sign in», keeping the section to come back to. */
export function signInPath(from: string, expired = false): string {
  const params = new URLSearchParams();
  if (expired) params.set("expired", "1");
  if (from !== "/" && from !== "/sign-in") params.set("next", from);
  const query = params.toString();
  return query === "" ? "/sign-in" : `/sign-in?${query}`;
}

/** A path of this web to return to, never another origin. */
export function safeNext(raw: string | null): string {
  const local = raw !== null && raw.startsWith("/") && !raw.startsWith("//");
  return local && !raw.includes("\\") ? raw : "/inbox";
}
