import { enInbox } from "./en-inbox.js";
import { enRequests } from "./en-requests.js";
import { enTokens } from "./en-tokens.js";

/** The English catalog, the default. Every text a person reads is here. */
export const en = {
  ...enInbox,
  ...enRequests,
  ...enTokens,
  "nav.label": "Sections",
  "nav.inbox": "Inbox",
  "nav.review": "Needs review",
  "nav.disputes": "Disputes",
  "nav.ledger": "Ledger",
  "nav.track": "Tracking",
  "nav.account": "Account",
  "nav.group.decide": "To decide",
  "nav.group.desk": "Desk",
  "track.lead": "What already left your inbox.",
  "list.where": "{n} of {total}",
  "list.keys": "Move with J and K, or the arrows.",
  "theme.label": "Appearance",
  "theme.dark": "Dark",
  "theme.light": "Light",
  "theme.system": "System",
  "lang.label": "Language",
  "signin.title": "Sign in",
  "signin.lead":
    "The login page emails you a link. No password.",
  "signin.continue": "Continue with email",
  "signin.note": "Hosted by the login provider.",
  "signin.checkTitle": "Check your email",
  "signin.checkLead":
    "Open the link the login page sent you, in this browser.",
  "signin.restart": "Use another email",
  "signin.notOnDeskTitle": "You're not on this desk",
  "signin.notOnDeskLead":
    "You signed in, but only the people this desk lists can approve. " +
    "Ask whoever runs it to add this id:",
  "signin.again": "Sign in with another account",
  "signin.expired":
    "Your session expired. Sign in and you'll be back on {path}.",
  "signin.failed": "The sign-in did not finish. Try again.",
  "signin.busy": "Signing you in…",
  "signin.unavailable":
    "This desk does not sign people in from the web yet.",
  "session.signOut": "Sign out",
  "session.signOutFailed": "Could not sign out. Try again.",
  "signin.retry": "Try again",
  "session.as": "Signed in as {handle}",
  "conn.online": "Connected to the desk",
  "conn.retrying": "Reconnecting to the desk",
  "conn.offline": "No connection to the desk",
  "palette.label": "Command menu",
  "palette.open": "Search or go to",
  "palette.placeholder": "Type a command",
  "palette.input": "Command",
  "palette.empty": "Nothing matches.",
  "palette.go": "Go to {name}",
  "palette.lang": "Switch to Spanish",
  "palette.hint": "Commands",
  "queue.waiting": "{count} waiting.",
  "queue.none": "Nothing waiting.",
  "queue.later": "The list arrives in a later release.",
} as const;

export type MessageKey = keyof typeof en;
