/**
 * The reading column (brief RELE-37 §5.3): what the proposer says the
 * unit is, and the failure the person has to judge, all fenced; a chore
 * (RELE-82) has no failure, and shows the criteria the person checks in
 * the diff in its place. A field
 * the desk now holds differently than when it was read says «changed».
 */

import type { ComponentChildren } from "preact";

import type { UnitView } from "../../api/units.js";
import { useI18n } from "../../i18n/context.js";
import { touched, type Change } from "../../inbox/changed.js";
import { Fence } from "./fence.js";

interface Props {
  view: UnitView;
  changes: readonly Change[];
}

export function ChangedMark(props: { on: boolean }) {
  const { t } = useI18n();
  if (!props.on) return null;
  return <span class="changed-mark">{t("changed.mark")}</span>;
}

interface PartProps {
  title: string;
  on: boolean;
  children: ComponentChildren;
}

function Part(props: PartProps) {
  return (
    <section class={props.on ? "part is-changed" : "part"}>
      <h3 class="label">{props.title} <ChangedMark on={props.on} /></h3>
      {props.children}
    </section>
  );
}

function Criteria({ view, changes, criteria }: Props & { criteria: readonly string[] }) {
  const { t } = useI18n();
  return (
    <Part title={t("review.criteria")} on={touched(changes, "spec.criteria")}>
      <Fence by={view.proposed_by}>
        <ul>{criteria.map((c, i) => <li key={i}>{c}</li>)}</ul>
      </Fence>
    </Part>
  );
}

function Failure({ view, changes }: Props) {
  const { t } = useI18n();
  const test = view.red_test;
  if (test === null) {
    return <Criteria view={view} changes={changes} criteria={view.spec.criteria ?? []} />;
  }
  const lines = test.failure_excerpt.split("\n");
  return (
    <Part title={t("review.failure")} on={touched(changes, "red_test")}>
      <Fence by={view.proposed_by} mono>
        <p class="mono part__path">{test.path}</p>
      </Fence>
      <Fence by={view.proposed_by} mono>
        <ol class="excerpt">
          {lines.map((line, i) => <li key={i}>{line}</li>)}
        </ol>
      </Fence>
      <dl class="pairs">
        <dt>{t("review.test")}</dt>
        <dd><Fence by={view.proposed_by} mono>{test.test_id}</Fence></dd>
        <dt>{t("review.cmd")}</dt>
        <dd class="mono">{test.cmd}</dd>
      </dl>
    </Part>
  );
}

export function Review({ view, changes }: Props) {
  const { t } = useI18n();
  const spec = view.spec;
  return (
    <article class="review" aria-labelledby="review-title">
      <p class="mono review__id">{view.id}</p>
      <Fence by={view.proposed_by}>
        <h2 id="review-title" class="review__title">{spec.summary}</h2>
      </Fence>
      <Part title={t("review.details")} on={touched(changes, "spec.details")}>
        <Fence by={view.proposed_by}>{spec.details}</Fence>
      </Part>
      {spec.out_of_scope.length > 0 && (
        <Part title={t("review.outOfScope")}
          on={touched(changes, "spec.out_of_scope")}>
          <Fence by={view.proposed_by}>
            <ul>{spec.out_of_scope.map((s, i) => <li key={i}>{s}</li>)}</ul>
          </Fence>
        </Part>
      )}
      <Failure view={view} changes={changes} />
    </article>
  );
}
