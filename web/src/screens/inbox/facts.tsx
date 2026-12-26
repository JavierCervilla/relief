/**
 * What the desk knows of the unit (brief RELE-37 §5.3), beside the
 * reading: how big it is and how it is judged, and folded on a phone, the
 * technical data. The protected paths are a proposer's text, fenced.
 */

import type { ComponentChildren } from "preact";

import type { UnitView } from "../../api/units.js";
import { useI18n } from "../../i18n/context.js";
import type { MessageKey } from "../../i18n/i18n.js";
import { adversaryFact } from "../../inbox/adversary.js";
import { touched, type Change } from "../../inbox/changed.js";
import { useNarrow } from "../../inbox/use-media.js";
import { Fact, FactsCard, Sha } from "./facts-parts.js";
import { Fence } from "./fence.js";

interface Props {
  view: UnitView;
  changes: readonly Change[];
}

function Protected({ view, changes }: Props) {
  const { t } = useI18n();
  const paths = view.protected_paths;
  const on = touched(changes, "protected_paths");
  return (
    <details class="fold">
      <summary class={on ? "is-changed" : undefined}>
        {t("facts.protected", { count: paths.length })}
      </summary>
      <Fence by={view.proposed_by} compact>
        <ul class="lines mono">{paths.map((x, i) => <li key={i}>{x}</li>)}</ul>
      </Fence>
    </details>
  );
}

function DeskFacts(props: Props) {
  const { t } = useI18n();
  const { view, changes } = props;
  const on = (field: string) => touched(changes, field);
  const n = view.acceptance.diff_budget_lines;
  const adversary = adversaryFact(view.acceptance.adversarial);
  const kind: MessageKey = `kind.${view.kind}`;
  const level: MessageKey = `level.${view.level}`;
  return (
    <div>
      <FactsCard label={t("facts.label")}>
        <Fact name={t("facts.kind")} on={on("kind")}>{t(kind)}</Fact>
        <Fact name={t("facts.level")} on={on("level")}>{t(level)}</Fact>
        <Fact name={t("facts.budget")} on={on("acceptance.diff_budget_lines")}>
          {t("facts.lines", { n })}
        </Fact>
        <Fact name={t("facts.adversary")}>
          {t(adversary.key, adversary.vars)}
        </Fact>
      </FactsCard>
      <Protected {...props} />
    </div>
  );
}

function Technical({ view, changes }: Props) {
  const { t } = useI18n();
  const on = (field: string) => touched(changes, field);
  const deps = view.deps.length === 0 ? t("facts.none") : view.deps.join(" ");
  const mono = (text: string) => <span class="mono">{text}</span>;
  return (
    <>
      <Fact name={t("facts.unit")}>
        <span class="review__id mono">{view.id}</span>
      </Fact>
      <Fact name={t("facts.repo")} on={on("repo")}>{mono(view.repo)}</Fact>
      <Fact name={t("facts.deps")} on={on("deps")}>{mono(deps)}</Fact>
      {view.red_test && (
        <Fact name={t("review.cmd")}>{mono(view.red_test.cmd)}</Fact>
      )}
      <Fact name={t("facts.base")} on={on("base_sha")}>
        <Sha sha={view.base_sha} what="base_sha" />
      </Fact>
      <Fact name={t("facts.commit")} on={on("unit_commit")}>
        <Sha sha={view.unit_commit} what="unit_commit" />
      </Fact>
    </>
  );
}

/** In sight on a wide screen; one tap away on a phone. */
function TechnicalCard(props: { children: ComponentChildren }) {
  const { t } = useI18n();
  const label = t("facts.technical");
  if (!useNarrow()) {
    return <FactsCard label={label}>{props.children}</FactsCard>;
  }
  return (
    <details class="fold fold--card">
      <summary class="facts__title">{label}</summary>
      <dl>{props.children}</dl>
    </details>
  );
}

export function Facts(props: Props) {
  const { t } = useI18n();
  return (
    <aside class="facts" aria-label={t("facts.label")}>
      <DeskFacts {...props} />
      <TechnicalCard><Technical {...props} /></TechnicalCard>
    </aside>
  );
}
