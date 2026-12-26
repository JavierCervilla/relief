/**
 * A phone's navigation, within the thumb's reach: what waits for a
 * decision, what is followed, and the account, with a mark on it when the
 * desk does not answer.
 */

import { useI18n } from "../i18n/context.js";
import type { ConnState } from "./connection.js";
import { Icon } from "./icons.js";
import { SectionLink } from "./link.js";
import {
  ACCOUNT,
  countOf,
  hubOf,
  TABS,
  type Section,
  type Tally,
} from "./sections.js";

interface TabProps {
  tab: Section;
  current: boolean;
  tally: Tally;
  conn: ConnState;
}

function Tab({ tab, current, tally, conn }: TabProps) {
  const { t } = useI18n();
  const count = countOf(tab, tally) ?? 0;
  return (
    <SectionLink class="tab" href={tab.path} current={current}>
      <span class="tab__icon">
        <Icon name={tab.icon} size={24} />
        {count > 0 && <span class="count">{count}</span>}
        {tab === ACCOUNT && conn !== "online" && (
          <span class="conn-dot" data-state={conn} />
        )}
      </span>
      <span class="tab__name">{t(tab.name)}</span>
    </SectionLink>
  );
}

interface Props {
  section: Section;
  tally: Tally;
  conn: ConnState;
}

export function TabBar({ section, tally, conn }: Props) {
  const { t } = useI18n();
  const at = hubOf(section) ?? section;
  return (
    <nav class="tab-bar" aria-label={t("nav.label")} data-under="">
      {TABS.map((tab) => (
        <Tab key={tab.path} tab={tab} current={tab === at} tally={tally}
          conn={conn} />
      ))}
    </nav>
  );
}
