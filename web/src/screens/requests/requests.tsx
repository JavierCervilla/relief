/**
 * «Requests» (RELE-71): what the agents asked the desk for, by state, and
 * the open one to mark accepted or dismissed with a reason the agent reads
 * through the API. `/requests/FR-…` opens that one; `/requests` opens the
 * first beside the list, or on a phone just the list. The web decides
 * nothing: the desk keeps the mark.
 */

import { useState } from "preact/hooks";

import type {
  FeatureRequest,
  FeatureRequestState,
} from "../../api/feature-requests.js";
import { useI18n } from "../../i18n/context.js";
import type { MessageKey } from "../../i18n/i18n.js";
import { useNarrow } from "../../inbox/use-media.js";
import { afterMark, countsOf, inState } from "../../requests/filter.js";
import { requestPath } from "../../requests/route.js";
import { useRequests } from "../../requests/use-requests.js";
import { navigate } from "../../router.js";
import { Band } from "../inbox/band.js";
import { Split, Toast, useWhere } from "../split.js";
import { Filters } from "./filters.js";
import { RequestList } from "./request-list.js";
import { RequestPanel } from "./request-panel.js";

interface Props {
  requestId: string | null;
  onExpired: () => void;
  /** A mark was written: the shell reads the counts again. */
  onMarked: () => void;
}

const go = (id: string | null, replace = true) =>
  navigate(requestPath(id), replace);

function useScreen({ requestId, onExpired, onMarked }: Props) {
  const requests = useRequests(onExpired);
  const narrow = useNarrow();
  const [picked, setPicked] = useState<FeatureRequestState>("open");
  const [done, setDone] = useState<FeatureRequest | null>(null);
  const list = requests.list;
  const named = list?.find((r) => r.id === requestId) ?? null;
  // The open request says which list it is in.
  const filter = named?.state ?? picked;
  const shown = list === null ? null : inState(list, filter);
  const open = named ?? (narrow ? null : shown?.[0] ?? null);
  const pick = (state: FeatureRequestState) => {
    setPicked(state);
    go(null);
  };
  const marked = (request: FeatureRequest) => {
    requests.put(request);
    setDone(request);
    onMarked();
    setPicked(filter === "open" ? "open" : request.state);
    go(afterMark(shown ?? [], request, filter));
  };
  const counts = list === null ? null : countsOf(list);
  return { requests, filter, pick, shown, open, counts, done, marked };
}

type State = ReturnType<typeof useScreen>;

function List({ s }: { s: State }) {
  const { t } = useI18n();
  const { failure, reload } = s.requests;
  const label: MessageKey = `requests.list.${s.filter}`;
  const empty: MessageKey = `requests.empty.${s.filter}`;
  return (
    <>
      <Filters counts={s.counts} filter={s.filter} onPick={s.pick} />
      {failure && <Band outcome={failure} onRetry={reload} />}
      {s.shown?.length === 0 ? <p class="empty">{t(empty)}</p> : (
        <RequestList shown={s.shown} open={s.open?.id ?? null}
          label={t(label)} onOpen={go} />
      )}
    </>
  );
}

/** What the last mark did. */
function useDone(done: FeatureRequest | null): string {
  const { t } = useI18n();
  if (done === null) return "";
  const state: MessageKey = `requests.state.${done.state}`;
  return t("requests.done", { id: done.id, state: t(state) });
}

export function RequestsScreen(props: Props) {
  const { t } = useI18n();
  const s = useScreen(props);
  const where = useWhere(s.shown, s.open?.id ?? null);
  return (
    <>
      <Toast text={useDone(s.done)} />
      <Split title={t("nav.requests")} lead={t("requests.lead")}
        list={<List s={s} />} where={where} onBack={() => go(null)}
        detail={s.open && (
          <RequestPanel key={s.open.id} request={s.open}
            onMarked={s.marked} onExpired={props.onExpired} />
        )} />
    </>
  );
}
