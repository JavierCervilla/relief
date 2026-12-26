/** The sidebar's sections, by what a person does with them. */

import { useI18n } from "../i18n/context.js";
import type { MessageKey } from "../i18n/i18n.js";
import { Icon } from "./icons.js";
import { SectionLink } from "./link.js";
import {
  countOf,
  inGroup,
  type Group,
  type Section,
  type Tally,
} from "./sections.js";

const GROUPS: readonly (readonly [Group, MessageKey])[] = [
  ["decide", "nav.group.decide"],
  ["track", "nav.track"],
  ["desk", "nav.group.desk"],
];

interface ItemProps {
  section: Section;
  current: boolean;
  tally: Tally;
}

function NavItem({ section, current, tally }: ItemProps) {
  const { t } = useI18n();
  const count = countOf(section, tally);
  return (
    <SectionLink class="nav-item" href={section.path} current={current}>
      <Icon name={section.icon} />
      <span class="nav-item__name">{t(section.name)}</span>
      {count !== null && <span class="count">{count}</span>}
    </SectionLink>
  );
}

export function Nav(props: { path: string; tally: Tally }) {
  const { t } = useI18n();
  return (
    <nav class="nav" aria-label={t("nav.label")}>
      {GROUPS.map(([group, name]) => (
        <div key={group} class="nav__group">
          <h2 class="nav__name">{t(name)}</h2>
          {inGroup(group).map((s) => (
            <NavItem key={s.path} section={s} tally={props.tally}
              current={s.path === props.path} />
          ))}
        </div>
      ))}
    </nav>
  );
}
