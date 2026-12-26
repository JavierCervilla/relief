/**
 * «Requests»' list, read from the desk once (every open request, and the
 * newest marked ones), and each mark put back in.
 */

import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import {
  getNewestRequests,
  getOpenRequests,
  type FeatureRequest,
} from "../api/feature-requests.js";
import type { Fetch, Result } from "../api/call.js";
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

/**
 * The open requests first and the newest after them, so a request marked
 * between the two reads is taken from the later one, with its mark.
 */
export async function readRequests(
  fetchFn: Fetch,
): Promise<Result<FeatureRequest[]>> {
  const open = await getOpenRequests(fetchFn);
  if (!open.ok) return open;
  const newest = await getNewestRequests(fetchFn);
  if (!newest.ok) return newest;
  const data = withOpen(newest.data.feature_requests, open.data);
  return { ok: true, status: 200, data };
}

export function useRequests(onExpired: () => void): Requests {
  const [list, setList] = useState<FeatureRequest[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<Outcome | null>(null);
  const turn = useRef(0);
  const reload = useCallback(() => {
    const mine = (turn.current += 1);
    setLoading(true);
    void readRequests(fetch).then((answer) => {
      if (mine !== turn.current) return;
      setLoading(false);
      if (answer.status === 401) return onExpired();
      setFailure(answer.ok ? null : failed(answer));
      if (answer.ok) setList(answer.data);
    });
  }, [onExpired]);
  useEffect(reload, [reload]);
  const put = useCallback((marked: FeatureRequest) => {
    setList((now) => (now === null ? null : withMark(now, marked)));
  }, []);
  return { list, loading, failure, reload, put };
}
