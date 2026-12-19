/**
 * «Requests»' list, read from the desk once (every open request, and the
 * newest marked ones), and each mark put back in.
 */

import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import {
  getFeatureRequests,
  type FeatureRequest,
} from "../api/feature-requests.js";
import { failed, type Outcome } from "../inbox/outcome.js";
import { withMark, withOpen } from "./filter.js";

export interface Requests {
  /** Null until the first answer. */
  list: FeatureRequest[] | null;
  loading: boolean;
  failure: Outcome | null;
  reload: () => void;
  put: (marked: FeatureRequest) => void;
}

export function useRequests(onExpired: () => void): Requests {
  const [list, setList] = useState<FeatureRequest[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<Outcome | null>(null);
  const turn = useRef(0);
  const reload = useCallback(() => {
    const mine = (turn.current += 1);
    setLoading(true);
    const reads = [getFeatureRequests(fetch, null), getFeatureRequests(fetch, "open")] as const;
    void Promise.all(reads).then(([all, open]) => {
      if (mine !== turn.current) return;
      setLoading(false);
      if (all.status === 401 || open.status === 401) return onExpired();
      if (!all.ok) return setFailure(failed(all));
      if (!open.ok) return setFailure(failed(open));
      setFailure(null);
      setList(withOpen(all.data.feature_requests, open.data.feature_requests));
    });
  }, [onExpired]);
  useEffect(reload, [reload]);
  const put = useCallback((marked: FeatureRequest) => {
    setList((now) => (now === null ? null : withMark(now, marked)));
  }, []);
  return { list, loading, failure, reload, put };
}
