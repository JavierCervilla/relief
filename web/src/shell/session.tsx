import type { Session } from "../api/client.js";
import { useI18n } from "../i18n/context.js";
import type { MessageKey } from "../i18n/i18n.js";
import type { ConnState } from "./connection.js";

const CONN_TEXT: Readonly<Record<ConnState, MessageKey>> = {
  online: "conn.online",
  retrying: "conn.retrying",
  offline: "conn.offline",
};

interface Props {
  session: Session;
  conn: ConnState;
  onSignOut: () => void;
}

function Mark(props: { handle: string; conn: ConnState; status: string }) {
  return (
    <span class="session__who" title={props.status}>
      <span class="human-mark" aria-hidden="true">
        {props.handle.slice(0, 2)}
      </span>
      <span class="conn-dot" data-state={props.conn} />
    </span>
  );
}

/** Who you are (a person's round mark), the link with the desk, sign out. */
export function SessionBox({ session, conn, onSignOut }: Props) {
  const { t } = useI18n();
  const status = t(CONN_TEXT[conn]);
  return (
    <div class="session">
      <Mark handle={session.handle} conn={conn} status={status} />
      <span class="session__name" aria-hidden="true">
        {session.handle}
      </span>
      <span class="visually-hidden">
        {t("session.as", { handle: session.handle })}
      </span>
      <span class="visually-hidden" role="status">
        {status}
      </span>
      <button type="button" class="btn--quiet btn" onClick={onSignOut}>
        {t("session.signOut")}
      </button>
    </div>
  );
}
