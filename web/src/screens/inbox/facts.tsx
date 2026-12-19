/**
 * The facts card next to the reading (brief RELE-37 §5.3): what the unit
 * is, what it may touch, how it is judged and where it came from. Paths,
 * checks and the source are a proposer's text, fenced.
 */

import { useI18n } from "../../i18n/context.js";
import { adversaryFact } from "../../inbox/adversary.js";
import { touched } from "../../inbox/changed.js";
import { Fence } from "./fence.js";
import { Fact, Lists, Sha, type FactsProps } from "./facts-parts.js";

function What({ view, changes }: FactsProps) {
  const { t } = useI18n();
  const on = (field: string) => touched(changes, field);
  const deps = view.deps.length === 0 ? t("facts.none") : view.deps.join(" ");
  return (
    <>
      <Fact name={t("facts.repo")} on={on("repo")}>
        <span class="mono">{view.repo}</span>
      </Fact>
      <Fact name={t("facts.level")} on={on("level")}>
        <span class="mono">{view.level} · {view.credit_weight}</span>
      </Fact>
      <Fact name={t("facts.kind")} on={on("kind")}>
        <span class="mono">{view.kind}</span>
      </Fact>
      <Fact name={t("facts.deps")} on={on("deps")}>
        <span class="mono">{deps}</span>
      </Fact>
    </>
  );
}

function Judged({ view, changes }: FactsProps) {
  const { t } = useI18n();
  const { diff_budget_lines: n, adversarial } = view.acceptance;
  const adversary = adversaryFact(adversarial);
  const budget = touched(changes, "acceptance.diff_budget_lines");
  return (
    <>
      <Fact name={t("facts.budget")} on={budget}>
        {t("facts.lines", { n })}
      </Fact>
      <Fact name={t("facts.adversary")} on={false}>
        {t(adversary.key, adversary.vars)}
      </Fact>
    </>
  );
}

function Origin({ view, changes }: FactsProps) {
  const { t } = useI18n();
  const by = view.proposed_by;
  return (
    <>
      <Fact name={t("facts.source")} on={false}>
        <span class="mono">{view.source.kind}</span>
        <Fence by={by} mono compact>{view.source.ref}</Fence>
      </Fact>
      <Fact name={t("facts.proposedBy")} on={false}>
        <Fence by={by} mono compact>
          {`${by.handle} · ${by.model} · ${by.harness}`}
        </Fence>
      </Fact>
      <Fact name={t("facts.base")} on={touched(changes, "base_sha")}>
        <Sha sha={view.base_sha} what="base_sha" />
      </Fact>
      <Fact name={t("facts.commit")} on={touched(changes, "unit_commit")}>
        <Sha sha={view.unit_commit} what="unit_commit" />
      </Fact>
    </>
  );
}

export function Facts(props: FactsProps) {
  const { t } = useI18n();
  return (
    <aside class="facts" aria-label={t("facts.label")}>
      <dl>
        <What {...props} />
        <Judged {...props} />
        <Lists {...props} />
        <Origin {...props} />
      </dl>
    </aside>
  );
}
