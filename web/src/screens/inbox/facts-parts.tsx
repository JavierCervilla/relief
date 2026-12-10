/** The pieces of the facts card: a fact, a short sha, the path lists. */

import type { ComponentChildren } from "preact";

import type { UnitView } from "../../api/units.js";
import { useI18n } from "../../i18n/context.js";
import { touched, type Change } from "../../inbox/changed.js";
import { CopyButton } from "./copy.js";
import { Fence } from "./fence.js";
import { ChangedMark } from "./review.js";

export interface FactsProps {
  view: UnitView;
  changes: readonly Change[];
}

interface FactProps {
  name: string;
  on: boolean;
  children: ComponentChildren;
}

export function Fact(props: FactProps) {
  return (
    <div class={props.on ? "fact is-changed" : "fact"}>
      <dt>{props.name} <ChangedMark on={props.on} /></dt>
      <dd>{props.children}</dd>
    </div>
  );
}

/** Seven characters to read, all forty to copy. */
export function Sha(props: { sha: string; what: string }) {
  const { t } = useI18n();
  const name = t("facts.copy", { what: props.what });
  return (
    <span class="sha">
      <span class="mono">{props.sha.slice(0, 7)}</span>
      <CopyButton value={props.sha} name={name} />
    </span>
  );
}

const items = (list: readonly string[]) => (
  <ul>{list.map((x, i) => <li key={i}>{x}</li>)}</ul>
);

/** The paths a fix may and may not touch, and the checks that judge it. */
export function Lists({ view, changes }: FactsProps) {
  const { t } = useI18n();
  const by = view.proposed_by;
  const count = view.protected_paths.length;
  return (
    <>
      <Fact name={t("facts.allowed")} on={touched(changes, "allowed_paths")}>
        <Fence by={by} mono compact>{items(view.allowed_paths)}</Fence>
      </Fact>
      <Fact name={t("facts.protectedName")}
        on={touched(changes, "protected_paths")}>
        <details class="fact__fold">
          <summary>{t("facts.protected", { count })}</summary>
          <Fence by={by} mono compact>{items(view.protected_paths)}</Fence>
        </details>
      </Fact>
      <Fact name={t("facts.checks")} on={touched(changes, "acceptance.checks")}>
        <Fence by={by} compact>{items(view.acceptance.checks)}</Fence>
      </Fact>
    </>
  );
}
