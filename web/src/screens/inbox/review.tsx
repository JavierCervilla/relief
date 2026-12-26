/**
 * The reading (brief RELE-37 §5.3): everything the proposer says, on one
 * fenced sheet, with the failure the person has to judge right under the
 * title. A chore (RELE-82) has no failure, and shows the criteria the
 * person checks in the diff in its place. A field the desk now holds
 * differently than when it was read says «changed».
 */

import type { UnitView } from "../../api/units.js";
import { touched, type Change } from "../../inbox/changed.js";
import { Fence } from "./fence.js";
import { Part } from "./review-part.js";

interface Props {
  view: UnitView;
  changes: readonly Change[];
}

const items = (list: readonly string[], cls = "lines") => (
  <ul class={cls}>{list.map((x, i) => <li key={i}>{x}</li>)}</ul>
);

function Failure({ view, changes }: Props) {
  const test = view.red_test;
  if (test === null) {
    return (
      <Part title="review.criteria" on={touched(changes, "spec.criteria")}>
        <div class="proof">{items(view.spec.criteria ?? [], "criteria")}</div>
      </Part>
    );
  }
  const lines = test.failure_excerpt.split("\n");
  return (
    <Part title="review.failure" on={touched(changes, "red_test")}>
      <div class="proof">
        <ol class="excerpt mono">
          {lines.map((line, i) => <li key={i}>{line}</li>)}
        </ol>
        <p>{test.test_id}</p>
        <p class="part__path mono">{test.path}</p>
      </div>
    </Part>
  );
}

/** What the change may touch, what it leaves out, how it is judged. */
function Limits({ view, changes }: Props) {
  const { spec, source } = view;
  const on = (field: string) => touched(changes, field);
  return (
    <div class="limits">
      <Part title="facts.allowed" on={on("allowed_paths")}>
        {items(view.allowed_paths, "lines mono")}
      </Part>
      {spec.out_of_scope.length > 0 && (
        <Part title="review.outOfScope" on={on("spec.out_of_scope")}>
          {items(spec.out_of_scope)}
        </Part>
      )}
      <Part title="facts.checks" on={on("acceptance.checks")}>
        {items(view.acceptance.checks, "lines mono")}
      </Part>
      <Part title="facts.source" on={false}>
        {items([`${source.kind} · ${source.ref}`], "lines mono")}
      </Part>
    </div>
  );
}

export function Review({ view, changes }: Props) {
  const spec = view.spec;
  return (
    <article class="review" aria-labelledby="review-title">
      <Fence by={view.proposed_by}>
        <h2 id="review-title" class="review__title">{spec.summary}</h2>
        <Failure view={view} changes={changes} />
        <Part title="review.details" on={touched(changes, "spec.details")}>
          <p class="part__text">{spec.details}</p>
        </Part>
        <Limits view={view} changes={changes} />
      </Fence>
    </article>
  );
}
