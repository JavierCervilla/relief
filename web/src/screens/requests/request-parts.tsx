/**
 * The open request's parts outside the agent's text (RELE-71): the
 * person's mark, and beside the reading, which request it is, who asked
 * when and the related unit. The mark's reason is a person's, so it is not
 * fenced.
 */

import type { ComponentChildren } from "preact";

import type { FeatureRequest } from "../../api/feature-requests.js";
import { useI18n } from "../../i18n/context.js";
import type { MessageKey } from "../../i18n/i18n.js";
import { utcMinute } from "../../inbox/age.js";
import { inboxPath } from "../../inbox/route.js";
import { SectionLink } from "../../shell/link.js";
import { Fact, FactsCard } from "../inbox/facts-parts.js";

export function Part(props: { title: string; children: ComponentChildren }) {
  return (
    <section class="part">
      <h3 class="part__title">{props.title}</h3>
      {props.children}
    </section>
  );
}

const Time = ({ at }: { at: string }) => (
  <time dateTime={at}>{utcMinute(at)}</time>
);

export function DecisionPart({ request }: { request: FeatureRequest }) {
  const { t } = useI18n();
  const decision = request.decision;
  if (decision === null || request.state === "open") return null;
  const mark: MessageKey = `requests.mark.${request.state}`;
  return (
    <section class="mark-card" aria-label={t("requests.decision")}>
      <p>
        <strong>{t(mark)}</strong> {t("requests.markedBy")}{" "}
        <span class="mono">{decision.by}</span> · <Time at={decision.at} />
      </p>
      <p class="part__text">{decision.reason}</p>
    </section>
  );
}

export function RequestFacts({ request }: { request: FeatureRequest }) {
  const { t } = useI18n();
  const state: MessageKey = `requests.state.${request.state}`;
  const unit = request.unit_id;
  return (
    <aside class="facts" aria-label={t("facts.label")}>
      <FactsCard label={t("facts.label")}>
        <Fact name={t("requests.id")}>
          <span class="review__id mono">{request.id}</span>
        </Fact>
        <Fact name={t("requests.state")}>{t(state)}</Fact>
        <Fact name={t("requests.askedWith")}>
          <span class="mono">{request.scope}</span>
        </Fact>
        <Fact name={t("requests.asked")}><Time at={request.created_at} /></Fact>
        {unit !== null && (
          <Fact name={t("requests.unit")}>
            <SectionLink class="mono" href={inboxPath(unit)}>{unit}</SectionLink>
          </Fact>
        )}
      </FactsCard>
    </aside>
  );
}
