/**
 * The desk's shell (RELE-41): the sections, the language, who you are and
 * the link with the desk, the command menu, and the section's screen.
 */

import type { ComponentChildren } from "preact";
import { useCallback, useMemo } from "preact/hooks";

import { endSession, type Inbox, type Session } from "../api/client.js";
import { useI18n } from "../i18n/context.js";
import { navigate } from "../router.js";
import { QueueScreen } from "../screens/queue.js";
import { shellCommands } from "./commands.js";
import { useConnection } from "./connection.js";
import { LangSwitch } from "./lang-switch.js";
import { Brand } from "./logo.js";
import { Nav } from "./nav.js";
import { Palette } from "./palette.js";
import { sectionOf, SECTIONS } from "./sections.js";
import { SessionBox } from "./session.js";

interface SidebarProps {
  path: string;
  inbox: Inbox | null;
  foot: ComponentChildren;
}

function Sidebar({ path, inbox, foot }: SidebarProps) {
  return (
    <aside class="sidebar">
      <Brand class="sidebar__brand" />
      <Nav path={path} inbox={inbox} />
      <div class="sidebar__spacer" />
      <div class="sidebar__foot">{foot}</div>
    </aside>
  );
}

interface Props {
  path: string;
  session: Session;
  onSignedOut: () => void;
}

function useShell(onSignedOut: () => void) {
  const i18n = useI18n();
  const expired = useCallback(() => {
    const next = encodeURIComponent(location.pathname);
    navigate(`/sign-in?expired=1&next=${next}`, true);
  }, []);
  const conn = useConnection(expired);
  const signOut = useCallback(() => {
    void endSession(fetch).then(onSignedOut);
  }, [onSignedOut]);
  const commands = useMemo(() => shellCommands(i18n, signOut), [i18n, signOut]);
  return { conn, signOut, commands };
}

export function Shell({ path, session, onSignedOut }: Props) {
  const { conn, signOut, commands } = useShell(onSignedOut);
  const section = sectionOf(path) ?? (SECTIONS[0] as (typeof SECTIONS)[0]);
  const foot = (
    <>
      <Palette commands={commands} />
      <LangSwitch />
      <SessionBox session={session} conn={conn.state} onSignOut={signOut} />
    </>
  );
  return (
    <div class="shell">
      <Sidebar path={section.path} inbox={conn.inbox} foot={foot} />
      <main class="main">
        <QueueScreen section={section} inbox={conn.inbox} />
      </main>
    </div>
  );
}
