/** The screen of a section: its own, or a count until it has one. */

import type { Hold } from "./held-expiry.js";
import { AccountScreen, type AccountProps } from "../screens/account.js";
import { DeskTokensScreen } from "../screens/desk-tokens/desk-tokens.js";
import { TrackScreen } from "../screens/hub.js";
import { InboxScreen } from "../screens/inbox/inbox.js";
import { QueueScreen } from "../screens/queue.js";
import { RequestsScreen } from "../screens/requests/requests.js";
import { inboxUnitOf } from "../inbox/route.js";
import { requestOf } from "../requests/route.js";
import { TRACK, type Section } from "./sections.js";

export interface ScreenProps {
  path: string;
  section: Section;
  account: AccountProps;
  onExpired: () => void;
  hold: Hold;
}

/** «Tracking» or «Account»; `under` when a screen of theirs is over it. */
export function Hub(p: {
  hub: Section; account: AccountProps; under: boolean;
}) {
  return p.hub === TRACK
    ? <TrackScreen tally={p.account.conn} under={p.under} />
    : <AccountScreen {...p.account} under={p.under} />;
}

/** «Inbox» (RELE-44), «Requests» (RELE-71) and «Tokens» (RELE-85). */
export function Screen(p: ScreenProps) {
  const { section, account: { conn }, onExpired } = p;
  switch (section.path) {
    case "/inbox":
      return <InboxScreen unitId={inboxUnitOf(p.path)} onExpired={onExpired}
        onDecided={conn.refresh} />;
    case "/requests":
      return <RequestsScreen requestId={requestOf(p.path)}
        onExpired={onExpired} onMarked={conn.refresh} />;
    case "/tokens":
      return <DeskTokensScreen onExpired={onExpired} hold={p.hold} />;
    default:
      return section.group === null
        ? <Hub hub={section} account={p.account} under={false} />
        : <QueueScreen section={section} tally={conn} />;
  }
}
