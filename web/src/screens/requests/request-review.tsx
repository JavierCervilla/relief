/**
 * The open request (RELE-71): its id and state, the person's mark when
 * there is one, and what the agent wrote, fenced: the title, what it
 * lacks and what it tried.
 */

import type { FeatureRequest } from "../../api/feature-requests.js";
import { useI18n } from "../../i18n/context.js";
import type { MessageKey } from "../../i18n/i18n.js";
import { Fence } from "../inbox/fence.js";
import { AskedPart, DecisionPart, Part, UnitPart } from "./request-parts.js";

export function RequestReview({ request }: { request: FeatureRequest }) {
  const { t } = useI18n();
  const by = { handle: request.handle, scope: request.scope };
  const state: MessageKey = `requests.state.${request.state}`;
  return (
    <article class="review" aria-labelledby="request-title">
      <p class="mono review__id">{request.id} · {t(state)}</p>
      <Fence by={by}>
        <h2 id="request-title" class="review__title">{request.title}</h2>
      </Fence>
      <DecisionPart request={request} />
      <Part title={t("requests.problem")}>
        <Fence by={by}>{request.problem}</Fence>
      </Part>
      {request.tried !== null && (
        <Part title={t("requests.tried")}>
          <Fence by={by}>{request.tried}</Fence>
        </Part>
      )}
      <UnitPart unitId={request.unit_id} />
      <AskedPart request={request} />
    </article>
  );
}
