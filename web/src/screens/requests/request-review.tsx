/**
 * The open request (RELE-71): the person's mark when there is one, and
 * what the agent wrote on one fenced sheet: what it asks for, what it
 * lacks and what it tried.
 */

import type { FeatureRequest } from "../../api/feature-requests.js";
import { useI18n } from "../../i18n/context.js";
import { Fence } from "../inbox/fence.js";
import { DecisionPart, Part } from "./request-parts.js";

export function RequestReview({ request }: { request: FeatureRequest }) {
  const { t } = useI18n();
  const by = { handle: request.handle, scope: request.scope };
  return (
    <article class="review" aria-labelledby="request-title">
      <DecisionPart request={request} />
      <Fence by={by}>
        <h2 id="request-title" class="review__title">{request.title}</h2>
        <Part title={t("requests.problem")}>
          <p class="part__text">{request.problem}</p>
        </Part>
        {request.tried !== null && (
          <Part title={t("requests.tried")}>
            <p class="part__text">{request.tried}</p>
          </Part>
        )}
      </Fence>
    </article>
  );
}
