/**
 * «Account»: who you are and the link with the desk, how the page looks
 * and in which language, and the way out. On a phone the agents' tokens
 * open from here too.
 */

import type { ComponentChildren } from "preact";

import type { Session } from "../api/client.js";
import { useI18n } from "../i18n/context.js";
import { useNarrow } from "../inbox/use-media.js";
import type { LiveConnection } from "../shell/connection.js";
import { CONN_TEXT } from "../shell/session.js";
import { LangSwitch, ThemeSwitch } from "../shell/switches.js";
import { GroupLinks, Page } from "./hub.js";

export interface AccountProps {
  session: Session;
  conn: LiveConnection;
  /** The desk did not take the last sign-out. */
  failed: boolean;
  onSignOut: () => void;
}

function Setting(props: { name: string; children: ComponentChildren }) {
  return (
    <li class="rows__item">
      <span class="rows__name">{props.name}</span>
      {props.children}
    </li>
  );
}

export function AccountScreen(p: AccountProps & { under: boolean }) {
  const { t } = useI18n();
  const narrow = useNarrow();
  const lead = `${t("session.as", { handle: p.session.handle })}. ` +
    `${t(CONN_TEXT[p.conn.state])}.`;
  return (
    <Page title={t("nav.account")} lead={lead} under={p.under}>
      {narrow && <GroupLinks group="desk" tally={p.conn} />}
      <ul class="rows">
        <Setting name={t("theme.label")}><ThemeSwitch /></Setting>
        <Setting name={t("lang.label")}><LangSwitch /></Setting>
      </ul>
      {narrow && p.failed && (
        <p class="session__error" role="alert">{t("session.signOutFailed")}</p>
      )}
      <button type="button" class="btn btn--out" onClick={p.onSignOut}>
        {t("session.signOut")}
      </button>
    </Page>
  );
}
