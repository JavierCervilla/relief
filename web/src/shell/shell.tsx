/**
 * The desk's shell (RELE-41): a sidebar on a wide screen, a tab bar on a
 * phone, and the section's screen. On a phone what a hub lists opens over
 * it. The screen keeps its place in the tree in both, so turning the phone
 * loses nothing a person typed or can see only once.
 */

import { useCallback, useMemo, useState } from "preact/hooks";

import { endSession, type Session } from "../api/client.js";
import { useI18n } from "../i18n/context.js";
import { useNarrow } from "../inbox/use-media.js";
import { navigate } from "../router.js";
import { Layer } from "../screens/layer.js";
import { shellCommands } from "./commands.js";
import { useConnection } from "./connection.js";
import { useHeldExpiry, type Hold } from "./held-expiry.js";
import { Hub, Screen, type ScreenProps } from "./screen.js";
import { hubOf, sectionOf, SECTIONS, type Section } from "./sections.js";
import { Sidebar } from "./sidebar.js";
import { signOutOutcome } from "./sign-out.js";
import { TabBar } from "./tab-bar.js";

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

/** The screen, over its hub when there is one. */
function Main({ hub, ...p }: ScreenProps & { hub: Section | null }) {
  const { t } = useI18n();
  return (
    <main class="main">
      {hub && <Hub hub={hub} account={p.account} under />}
      <Layer pushed={hub !== null} back={hub ? t(hub.name) : ""}
        onBack={() => hub && navigate(hub.path, true)}>
        <Screen {...p} />
      </Layer>
    </main>
  );
}

export function Shell({ path, session, ...leave }: Props) {
  const narrow = useNarrow();
  const s = useShell(leave);
  const section = sectionOf(path) ?? (SECTIONS[0] as Section);
  const account = { session, conn: s.conn, failed: s.failed,
    onSignOut: s.signOut };
  return (
    <div class="shell">
      {!narrow && (
        <Sidebar {...account} section={section} commands={s.commands} />
      )}
      <Main path={path} section={section} account={account}
        hub={narrow ? hubOf(section) : null} onExpired={s.expired}
        hold={s.hold} />
      {narrow && (
        <TabBar section={section} tally={s.conn} conn={s.conn.state} />
      )}
    </div>
  );
}
