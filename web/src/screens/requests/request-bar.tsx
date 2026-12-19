/**
 * The action bar under the open request (RELE-71): «Dismiss» and «Accept»
 * while it is open; once marked, «Change the mark».
 */

import type { FeatureRequest, Mark } from "../../api/feature-requests.js";
import { useI18n } from "../../i18n/context.js";

interface Props {
  request: FeatureRequest;
  busy: boolean;
  onMark: (state: Mark) => void;
}

function Marked({ request, busy, onMark }: Props) {
  const { t } = useI18n();
  const state = request.state === "open" ? "accepted" : request.state;
  return (
    <div class="action-bar" role="region"
      aria-label={t("requests.bar.markedLabel", { id: request.id })}>
      <span class="action-bar__status">{t("requests.bar.marked")}</span>
      <button type="button" class="btn btn--quiet" disabled={busy}
        onClick={() => onMark(state)}>
        {t("requests.change")}
      </button>
    </div>
  );
}

export function RequestBar(props: Props) {
  const { t } = useI18n();
  const { request, busy, onMark } = props;
  if (request.state !== "open") return <Marked {...props} />;
  return (
    <div class="action-bar" role="region"
      aria-label={t("requests.bar.openLabel", { id: request.id })}>
      <span class="action-bar__status">{t("requests.bar.open")}</span>
      <button type="button" class="btn btn--reject" disabled={busy}
        onClick={() => onMark("dismissed")}>
        {t("requests.dismiss")}
      </button>
      <button type="button" class="btn btn--primary" disabled={busy}
        onClick={() => onMark("accepted")}>
        {t("requests.accept")}
      </button>
    </div>
  );
}
