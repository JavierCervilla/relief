/** The pieces of the facts: a card, a fact, a short sha. */

import type { ComponentChildren } from "preact";

import { useI18n } from "../../i18n/context.js";
import { CopyButton } from "./copy.js";
import { ChangedMark } from "./review-part.js";

interface CardProps {
  label: string;
  children: ComponentChildren;
}

export function FactsCard({ label, children }: CardProps) {
  return (
    <section class="facts__card" aria-label={label}>
      <h3 class="facts__title">{label}</h3>
      <dl>{children}</dl>
    </section>
  );
}

interface FactProps {
  name: string;
  on?: boolean;
  children: ComponentChildren;
}

export function Fact({ name, on = false, children }: FactProps) {
  return (
    <div class={on ? "fact is-changed" : "fact"}>
      <dt>{name} <ChangedMark on={on} /></dt>
      <dd>{children}</dd>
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
