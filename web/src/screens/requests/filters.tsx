/** «Open · 3», «Accepted · 1», «Dismissed · 2» (RELE-71): one is pressed. */

import type { FeatureRequestState } from "../../api/feature-requests.js";
import { useI18n } from "../../i18n/context.js";
import type { MessageKey } from "../../i18n/i18n.js";
import { STATES, type Counts } from "../../requests/filter.js";

interface Props {
  counts: Counts | null;
  filter: FeatureRequestState;
  onPick: (state: FeatureRequestState) => void;
}

export function Filters({ counts, filter, onPick }: Props) {
  const { t } = useI18n();
  return (
    <div class="filters" role="group" aria-label={t("requests.filter")}>
      {STATES.map((state) => {
        const key: MessageKey = `requests.filter.${state}`;
        const pressed = state === filter;
        return (
          <button key={state} type="button" aria-pressed={pressed}
            class={pressed ? "btn" : "btn btn--quiet"}
            onClick={() => onPick(state)}>
            {t(key, { n: counts?.[state] ?? "…" })}
          </button>
        );
      })}
    </div>
  );
}
