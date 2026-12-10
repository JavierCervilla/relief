/** The inbox's list, read from the desk, and what leaves it (RELE-44). */

import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import { getProposedPage, type UnitSummary } from "../api/units.js";
import { failed, type Outcome } from "./outcome.js";
import { readQueue } from "./queue.js";

export interface Queue {
  /** Null until the first answer. */
  units: UnitSummary[] | null;
  loading: boolean;
  failure: Outcome | null;
  reload: () => void;
  drop: (id: string) => void;
}

export function useQueue(onExpired: () => void): Queue {
  const [units, setUnits] = useState<UnitSummary[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<Outcome | null>(null);
  const turn = useRef(0);
  // What left the list while the read in flight was on its way.
  const gone = useRef(new Set<string>());
  const reload = useCallback(() => {
    const mine = (turn.current += 1);
    const left = (gone.current = new Set());
    setLoading(true);
    void readQueue((c) => getProposedPage(fetch, c)).then((answer) => {
      if (mine !== turn.current) return;
      setLoading(false);
      if (answer.status === 401) return onExpired();
      setFailure(answer.ok ? null : failed(answer));
      if (answer.ok) setUnits(answer.data.filter((u) => !left.has(u.id)));
    });
  }, [onExpired]);
  useEffect(reload, [reload]);
  const drop = useCallback((id: string) => {
    gone.current.add(id);
    setUnits((list) => list?.filter((u) => u.id !== id) ?? null);
  }, []);
  return { units, loading, failure, reload, drop };
}
