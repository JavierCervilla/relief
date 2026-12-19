/**
 * «Requests» (RELE-71): what the agents asked the desk for, by state, and
 * the open one to mark accepted or dismissed with a reason the agent reads
 * through the API. The web decides nothing: the desk keeps the mark.
 */

import { useState } from "preact/hooks";

import type {
  FeatureRequest,
  FeatureRequestState,
} from "../../api/feature-requests.js";
import { useI18n } from "../../i18n/context.js";
import type { MessageKey } from "../../i18n/i18n.js";
import { countsOf, inState, openOf } from "../../requests/filter.js";
import { useRequests } from "../../requests/use-requests.js";
import { Band } from "../inbox/band.js";
import { Filters } from "./filters.js";
import { RequestList } from "./request-list.js";
import { RequestPanel } from "./request-panel.js";

interface Props {
  onExpired: () => void;
  /** A mark was written: the shell reads the counts again. */
  onMarked: () => void;
}

function useScreen({ onExpired, onMarked }: Props) {
  const requests = useRequests(onExpired);
  const [filter, setFilter] = useState<FeatureRequestState>("open");
  const [chosen, setChosen] = useState<string | null>(null);
  const [done, setDone] = useState<FeatureRequest | null>(null);
  const list = requests.list;
  const shown = list === null ? null : inState(list, filter);
  const marked = (request: FeatureRequest) => {
    requests.put(request);
    setFilter(request.state);
    setChosen(request.id);
    setDone(request);
    onMarked();
  };
  const counts = list === null ? null : countsOf(list);
  const open = shown?.find((r) => r.id === openOf(shown, chosen)) ?? null;
  return { requests, filter, setFilter, setChosen, shown, open, counts,
    done, marked };
}

/** What the last mark did, said to a screen reader. */
function Live({ done }: { done: FeatureRequest | null }) {
  const { t } = useI18n();
  let text = "";
  if (done !== null) {
    const state: MessageKey = `requests.state.${done.state}`;
    text = t("requests.done", { id: done.id, state: t(state) });
  }
  return <p class="inbox__live mono" role="status">{text}</p>;
}

export function RequestsScreen(props: Props) {
  const { t } = useI18n();
  const s = useScreen(props);
  const failure = s.requests.failure;
  const list: MessageKey = `requests.list.${s.filter}`;
  const empty: MessageKey = `requests.empty.${s.filter}`;
  return (
    <>
      <header class="main__head">
        <h1 class="title-l">{t("nav.requests")}</h1>
        <Filters counts={s.counts} filter={s.filter} onPick={s.setFilter} />
        <Live done={s.done} />
      </header>
      {failure && <Band outcome={failure} onRetry={s.requests.reload} />}
      {s.shown?.length === 0 ? <p class="empty">{t(empty)}</p> : (
        <div class="inbox">
          <RequestList shown={s.shown} open={s.open?.id ?? null}
            label={t(list)} onOpen={s.setChosen} />
          {s.open && <RequestPanel key={s.open.id} request={s.open}
            onMarked={s.marked} onExpired={props.onExpired} />}
        </div>
      )}
    </>
  );
}
