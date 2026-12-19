/**
 * The open request's parts outside the agent's text (RELE-71): the
 * person's mark, the related unit and who asked when. The mark's reason
 * is a person's, so it is not fenced.
 */

import type { ComponentChildren } from "preact";

import type { FeatureRequest } from "../../api/feature-requests.js";
import { useI18n } from "../../i18n/context.js";
import type { MessageKey } from "../../i18n/i18n.js";
import { utcMinute } from "../../inbox/age.js";
import { inboxPath } from "../../inbox/route.js";
import { navigate, plainClick } from "../../router.js";

export function Part(props: { title: string; children: ComponentChildren }) {
  return (
    <section class="part">
      <h3 class="label">{props.title}</h3>
      {props.children}
    </section>
  );
}

const Time = ({ at }: { at: string }) => (
  <time class="mono" dateTime={at}>{utcMinute(at)}</time>
);

export function DecisionPart({ request }: { request: FeatureRequest }) {
  const { t } = useI18n();
  const decision = request.decision;
  if (decision === null || request.state === "open") return null;
  const mark: MessageKey = `requests.mark.${request.state}`;
  return (
    <Part title={t("requests.decision")}>
      <p class="part__line">
        <strong>{t(mark)}</strong> {t("requests.markedBy")}{" "}
        <span class="mono">{decision.by}</span> · <Time at={decision.at} />
      </p>
      <p class="part__text">{decision.reason}</p>
    </Part>
  );
}

/** The unit the agent named, opened in «Inbox» on a plain click. */
export function UnitPart({ unitId }: { unitId: string | null }) {
  const { t } = useI18n();
  if (unitId === null) return null;
  const go = (event: MouseEvent) => {
    if (!plainClick(event)) return;
    event.preventDefault();
    navigate(inboxPath(unitId));
  };
  return (
    <Part title={t("requests.unit")}>
      <p class="mono part__line">
        <a href={inboxPath(unitId)} onClick={go}>{unitId}</a>
      </p>
    </Part>
  );
}

export function AskedPart({ request }: { request: FeatureRequest }) {
  const { t } = useI18n();
  return (
    <Part title={t("requests.asked")}>
      <p class="part__line part__muted">
        {t("requests.askedBy")} <span class="mono">{request.handle}</span>{" "}
        {t("requests.askedWith")} <span class="mono">{request.scope}</span>
        {" · "}<Time at={request.created_at} />
      </p>
    </Part>
  );
}
