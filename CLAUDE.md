# relief (Relevo): rules for agents

- `README.md`, `CHANGELOG.md` and `ROADMAP.md` are updated in the same PR as any visible change: a new or
  changed route, tool, scope, workflow, store version, verdict, configuration or limit.
- The README never claims what the code does not do. What is planned goes under «Qué no hay todavía»,
  never as if it worked.
- `tests/docs/readme.drift.test.ts` enforces the names: every HTTP route (with its scopes) and every MCP
  tool must be in the README's tables, and the README may not name one that does not exist outside
  «Qué no hay todavía». What each one does is checked by reading the code in review.
- Relevo is independent: its API is read by any client with a read token. Do not describe another
  product as its reader or its interface.
