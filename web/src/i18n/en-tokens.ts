/** The English text of «Tokens» (RELE-85), spread into `en.ts`. */
export const enTokens = {
  "nav.tokens": "Tokens",
  "tokens.title": "Agent tokens",
  "tokens.lead":
    "Agents talk to the desk with these tokens. A token is shown once, " +
    "when it is minted; the desk keeps only its fingerprint.",
  "tokens.mint.title": "Mint a token",
  "tokens.scope": "What for",
  "tokens.scope.agent": "An agent that leases units and solves them",
  "tokens.scope.adversary": "An adversary that attacks what was accepted (J6)",
  "tokens.scope.proposer": "An agent that proposes units",
  "tokens.scope.maintainer": "An agent that publishes and rejects units in your name",
  "tokens.scope.issuer":
    "Issuer: your sessions get their own tokens with it, valid for 24 h",
  "tokens.scope.reader": "Read only (scripts, the migration signal)",
  "tokens.handle": "Agent name",
  "tokens.handleHint":
    "A Relevo name. All its tokens share one request pace. A read-only " +
    "token has no name.",
  "tokens.handleInvalid": "Letters, digits and single hyphens, up to 39.",
  "tokens.mint": "Mint token",
  "tokens.list": "Live tokens · {n}",
  "tokens.empty": "No tokens yet.",
  "tokens.col.hash": "Fingerprint",
  "tokens.col.scope": "What for",
  "tokens.col.handle": "Agent",
  "tokens.col.created": "Minted",
  "tokens.col.action": "Action",
  "tokens.revoke": "Revoke",
  "tokens.humanNote":
    "Person tokens (human) are not minted here: they come from the " +
    "command line and decide nothing.",
  "tokens.minted.title": "Token minted for {who}",
  "tokens.minted.reader": "read only",
  "tokens.minted.lead":
    "Copy it now and keep it where the agent reads it, such as " +
    "RELEVO_TOKEN in its settings. It is not shown again: if you lose " +
    "it, mint another and revoke this one.",
  "tokens.minted.label": "Token · {scope}",
  "tokens.copy": "Copy",
  "tokens.copied": "Copied",
  "tokens.kept": "I've saved it",
  "tokens.minted.foot":
    "Once you leave this screen the token is gone from the page. The " +
    "desk keeps only its fingerprint {prefix}.",
  "tokens.revoke.title": "Revoke token {prefix}",
  "tokens.revoke.body":
    "{scope} token of {who}, minted {date}. Its next request to the " +
    "desk gets a 401.",
  "tokens.revoke.hint":
    "This cannot be undone: to go on, that agent needs a new token.",
  "tokens.revoke.confirm": "Revoke token",
  "tokens.cancel": "Cancel",
  "tokens.revoked": "Token {prefix} revoked.",
} as const;
