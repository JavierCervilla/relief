/**
 * The desk's shell (RELE-41): the sections, the language, who you are and
 * the link with the desk, the command menu, and the section's screen.
 */

import type { ComponentChildren } from "preact";
import { useCallback, useMemo, useState } from "preact/hooks";

import { endSession, type Session } from "../api/client.js";
import { useI18n } from "../i18n/context.js";
import { inboxUnitOf } from "../inbox/route.js";
import { DeskTokensScreen } from "../screens/desk-tokens/desk-tokens.js";
import { InboxScreen } from "../screens/inbox/inbox.js";
import { QueueScreen } from "../screens/queue.js";
import { RequestsScreen } from "../screens/requests/requests.js";
import { shellCommands } from "./commands.js";
import { useConnection } from "./connection.js";
import { useHeldExpiry, type Hold } from "./held-expiry.js";
import { LangSwitch } from "./lang-switch.js";
import { Brand } from "./logo.js";
import { Nav } from "./nav.js";
import { Palette } from "./palette.js";
import { sectionOf, SECTIONS, type Section, type Tally } from "./sections.js";
import { SessionBox } from "./session.js";
import { signOutOutcome } from "./sign-out.js";

interface SidebarProps {
  path: string;
  tally: Tally;
  foot: ComponentChildren;
}

function Sidebar({ path, tally, foot }: SidebarProps) {
  return (
    <aside class="sidebar">
      <Brand class="sidebar__brand" />
      <Nav path={path} tally={tally} />
      <div class="sidebar__spacer" />
      <div class="sidebar__foot">{foot}</div>
    </aside>
  );
}

interface Props {
  path: string;
  session: Session;
  /** Called only once the desk confirmed the session is gone. */
  onSignedOut: () => void;
  /** The desk answered 401: the session ended on its own. */
  onExpired: () => void;
}

type Leave = Pick<Props, "onSignedOut" | "onExpired">;

function useShell({ onSignedOut, onExpired }: Leave) {
  const i18n = useI18n();
  const { expired, keep, release } = useHeldExpiry(onExpired);
  const conn = useConnection(expired);
  const { refresh } = conn;
  const hold = useCallback<Hold>((on) => {
    if (on) keep();
    else if (release()) refresh();
  }, [keep, release, refresh]);
  const [failed, setFailed] = useState(false);
  const signOut = useCallback(() => {
    setFailed(false);
    void endSession(fetch).then((result) => {
      if (signOutOutcome(result) === "out") onSignedOut();
      else setFailed(true);
    });
  }, [onSignedOut]);
  const commands = useMemo(() => shellCommands(i18n, signOut), [i18n, signOut]);
  return { conn, signOut, commands, failed, expired, hold };
}

interface ScreenProps {
  path: string;
  section: Section;
  conn: ReturnType<typeof useConnection>;
  onExpired: () => void;
  hold: Hold;
}

/** «Inbox» (RELE-44), «Requests» (RELE-71) and «Tokens» (RELE-85). */
function Screen({ path, section, conn, onExpired, hold }: ScreenProps) {
  if (section.path === "/requests") {
    return <RequestsScreen onExpired={onExpired} onMarked={conn.refresh} />;
  }
  if (section.path === "/tokens") {
    return <DeskTokensScreen onExpired={onExpired} hold={hold} />;
  }
  if (section.path !== "/inbox") {
    return <QueueScreen section={section} tally={conn} />;
  }
  const unitId = inboxUnitOf(path);
  return (
    <InboxScreen unitId={unitId} onExpired={onExpired}
      onDecided={conn.refresh} />
  );
}

export function Shell({ path, session, ...leave }: Props) {
  const { t } = useI18n();
  const { conn, signOut, commands, failed, ...held } = useShell(leave);
  const section = sectionOf(path) ?? (SECTIONS[0] as (typeof SECTIONS)[0]);
  const foot = (
    <>
      <Palette commands={commands} />
      <LangSwitch />
      <SessionBox session={session} conn={conn.state} onSignOut={signOut} />
      {failed && <p class="session__error" role="alert">
        {t("session.signOutFailed")}
      </p>}
    </>
  );
  return (
    <div class="shell">
      <Sidebar path={section.path} tally={conn} foot={foot} />
      <main class="main">
        <Screen path={path} section={section} conn={conn}
          onExpired={held.expired} hold={held.hold} />
      </main>
    </div>
  );
}
