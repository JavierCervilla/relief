/**
 * The band over the open unit: what the desk answered when it is not a
 * plain success (brief RELE-37 §5.3, §5.6), with «Retry» when sending it
 * again is the way on, and what changed when the unit changed.
 */

import { useI18n } from "../../i18n/context.js";
import type { Change } from "../../inbox/changed.js";
import type { Outcome } from "../../inbox/outcome.js";

interface Props {
  outcome: Outcome;
  onRetry: () => void;
}

export function Band({ outcome, onRetry }: Props) {
  const { t } = useI18n();
  const urgent = outcome.tone === "error";
  return (
    <div class={`band band--${outcome.tone}`} role={urgent ? "alert" : "status"}>
      <p>{t(outcome.key, outcome.vars)}</p>
      {outcome.effect === "retry" && (
        <button type="button" class="btn" onClick={onRetry}>
          {t("inbox.retry")}
        </button>
      )}
    </div>
  );
}

/** Each approved field that changed, folded, with before and after. */
export function Changes(props: { changes: readonly Change[] }) {
  const { t } = useI18n();
  if (props.changes.length === 0) {
    return <p class="changes__none">{t("inbox.staleSame")}</p>;
  }
  return (
    <section class="changes" aria-label={t("changed.list")}>
      {props.changes.map((c) => (
        <details key={c.field} class="change">
          <summary>
            <code class="mono">{c.field}</code>
            <span class="changed-mark">{t("changed.mark")}</span>
          </summary>
          <p class="label">{t("changed.before")}</p>
          <pre class="change__value">{c.before}</pre>
          <p class="label">{t("changed.after")}</p>
          <pre class="change__value">{c.after}</pre>
        </details>
      ))}
    </section>
  );
}
