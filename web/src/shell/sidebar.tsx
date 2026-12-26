/** A wide screen's sidebar: where to go, the command menu and who you are. */

import type { AccountProps } from "../screens/account.js";
import { useI18n } from "../i18n/context.js";
import type { Command } from "./commands.js";
import { Brand } from "./logo.js";
import { Nav } from "./nav.js";
import { Palette } from "./palette.js";
import { ACCOUNT, type Section } from "./sections.js";
import { SessionBox } from "./session.js";

interface Props extends AccountProps {
  section: Section;
  commands: Command[];
}

export function Sidebar({ section, commands, conn, ...p }: Props) {
  const { t } = useI18n();
  return (
    <aside class="sidebar">
      <Brand class="sidebar__brand" />
      <Palette commands={commands} />
      <Nav path={section.path} tally={conn} />
      <div class="sidebar__spacer" />
      {p.failed && (
        <p class="session__error" role="alert">{t("session.signOutFailed")}</p>
      )}
      <SessionBox session={p.session} conn={conn.state}
        current={section === ACCOUNT} onSignOut={p.onSignOut} />
    </aside>
  );
}
