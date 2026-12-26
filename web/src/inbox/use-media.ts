/** Whether a media query matches now, kept in sync. */

import { useEffect, useState } from "preact/hooks";

/** Touch screens and narrow ones slide; the rest hold (RELE-37). */
export const SLIDE_QUERY = "(pointer: coarse), (max-width: 767px)";

/** One screen at a time, with the tab bar: a phone. */
const NARROW_QUERY = "(max-width: 767px)";

export function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const sync = () => setMatches(list.matches);
    sync();
    list.addEventListener("change", sync);
    return () => list.removeEventListener("change", sync);
  }, [query]);
  return matches;
}

export const useNarrow = (): boolean => useMedia(NARROW_QUERY);
