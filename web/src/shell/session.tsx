import type { Session } from "../api/client.js";
import { useI18n } from "../i18n/context.js";
import type { MessageKey } from "../i18n/i18n.js";
import type { ConnState } from "./connection.js";
import { Icon } from "./icons.js";
import { SectionLink } from "./link.js";
import { ACCOUNT } from "./sections.js";

export const CONN_TEXT: Readonly<Record<ConnState, MessageKey>> = {
  online: "conn.online",
  retrying: "conn.retrying",
  offline: "conn.offline",
};

interface Props {
  session: Session;
  conn: ConnState;
  current: boolean;
  onSignOut: () => void;
}

/** A person's round mark, with the link with the desk on it. */
function Mark(props: { handle: string; conn: ConnState }) {
  return (
    <span class="session__who">
      <span class="human-mark" aria-hidden="true">
        {props.handle.slice(0, 2)}
      </span>
      <span class="conn-dot" data-state={props.conn} />
    </span>
  );
}

/** Who you are, which opens the account; the link with the desk; and out. */
export function SessionBox({ session, conn, current, onSignOut }: Props) {
  const { t } = useI18n();
  const { handle } = session;
  return (
    <div class="session">
      <SectionLink class="session__account" href={ACCOUNT.path}
        current={current}>
        <Mark handle={handle} conn={conn} />
        <span class="session__text">
          <span class="session__name" aria-hidden="true">{handle}</span>
          <span class="visually-hidden">{t("session.as", { handle })}</span>
          <span class="session__conn" role="status">{t(CONN_TEXT[conn])}</span>
        </span>
      </SectionLink>
      <button type="button" class="icon-btn session__out" onClick={onSignOut}
        aria-label={t("session.signOut")} title={t("session.signOut")}>
        <Icon name="out" />
      </button>
    </div>
  );
}
