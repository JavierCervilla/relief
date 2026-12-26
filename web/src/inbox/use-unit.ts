/**
 * The open unit, read from the desk with the hash a person would sign
 * today. While the next one loads, the last one stays on screen (dimmed by
 * the caller): the panel never blinks to white (brief RELE-37 §5.3).
 */

import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import { getUnit, type UnitView } from "../api/units.js";
import { failed, type Outcome } from "./outcome.js";

export interface OpenUnit {
  view: UnitView | null;
  loading: boolean;
  failure: Outcome | null;
  /** Reads the unit again; resolves to the new view, or null. */
  reload: () => Promise<UnitView | null>;
}

export function useUnit(id: string | null, onExpired: () => void): OpenUnit {
  const [view, setView] = useState<UnitView | null>(null);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<Outcome | null>(null);
  // Each read has its turn: only the last one started may land.
  const turn = useRef(0);
  const reload = useCallback(async () => {
    const mine = (turn.current += 1);
    // Nothing open: the last unit does not wait behind the list (a phone).
    if (id === null) {
      setView(null);
      return null;
    }
    setLoading(true);
    const answer = await getUnit(fetch, id);
    if (mine !== turn.current) return null;
    setLoading(false);
    if (answer.status === 401) onExpired();
    setFailure(answer.ok || answer.status === 401 ? null : failed(answer));
    if (answer.ok) setView(answer.data);
    return answer.ok ? answer.data : null;
  }, [id, onExpired]);
  useEffect(() => void reload(), [reload]);
  return { view, loading, failure, reload };
}
