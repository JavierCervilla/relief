/** A phone's hubs: the sections of a group, as a list to go into. */

import type { ComponentChildren } from "preact";

import { useI18n } from "../i18n/context.js";
import { Icon } from "../shell/icons.js";
import { SectionLink } from "../shell/link.js";
import {
  countOf,
  inGroup,
  type Group,
  type Tally,
} from "../shell/sections.js";

export function GroupLinks(props: { group: Group; tally: Tally }) {
  const { t } = useI18n();
  return (
    <ul class="rows">
      {inGroup(props.group).map((s) => (
        <li key={s.path}>
          <SectionLink class="rows__item" href={s.path}>
            <Icon name={s.icon} size={22} />
            <span class="rows__name">{t(s.name)}</span>
            <span class="rows__value">{countOf(s, props.tally)}</span>
            <Icon name="go" size={18} />
          </SectionLink>
        </li>
      ))}
    </ul>
  );
}

/** A screen that is not a list with something open beside it. */
export function Page(props: {
  title: string;
  lead?: string;
  under?: boolean;
  children: ComponentChildren;
}) {
  return (
    <div class="page" data-under={props.under === true ? "" : undefined}>
      <header class="head">
        <h1 class="title-l">{props.title}</h1>
        {props.lead !== undefined && <p class="head__lead">{props.lead}</p>}
      </header>
      {props.children}
    </div>
  );
}

interface TrackProps {
  tally: Tally;
  under: boolean;
}

export function TrackScreen({ tally, under }: TrackProps) {
  const { t } = useI18n();
  return (
    <Page title={t("nav.track")} lead={t("track.lead")} under={under}>
      <GroupLinks group="track" tally={tally} />
    </Page>
  );
}
