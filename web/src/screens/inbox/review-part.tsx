/** A part of the reading, and the mark on what the desk now holds new. */

import type { ComponentChildren } from "preact";

import { useI18n } from "../../i18n/context.js";
import type { MessageKey } from "../../i18n/i18n.js";

export function ChangedMark(props: { on: boolean }) {
  const { t } = useI18n();
  if (!props.on) return null;
  return <span class="changed-mark">{t("changed.mark")}</span>;
}

interface PartProps {
  title: MessageKey;
  on: boolean;
  children: ComponentChildren;
}

export function Part(props: PartProps) {
  const { t } = useI18n();
  return (
    <section class={props.on ? "part is-changed" : "part"}>
      <h3 class="part__title">
        {t(props.title)} <ChangedMark on={props.on} />
      </h3>
      {props.children}
    </section>
  );
}
