# relief (Relevo): rules for agents

- `README.md`, `CHANGELOG.md` and `ROADMAP.md` are updated in the same PR as any visible change: a new or
  changed route, tool, scope, workflow, store version, verdict, configuration or limit.
- A desk unit never edits `CHANGELOG.md`: its entry goes to `changes/<unit id>.md` (a `###` heading and its bullets,
  in Spanish), and the `changelog-fold` workflow moves it under «[No publicado]» after the merge. Units start from
  older bases, and two that both edit the top of the changelog conflict, so the second gets no CI and is lost.
  A unit's proposal lists `changes/<unit id>.md` in `allowed_paths` and asks for that file in its spec.
- The README never claims what the code does not do. What is planned goes under «Qué no hay todavía»,
  never as if it worked.
- `tests/docs/readme.drift.test.ts` enforces the names: every route of `ROUTE_TABLE` (with its scopes)
  and every registered MCP tool must be in the README's tables, and the README may not name one that does
  not exist outside «Qué no hay todavía». `matchRoute` builds its `:id` routes from `ROUTE_TABLE`: add a
  route there, never as a hand-written branch in `matchRoute`, which the test cannot see. What each route
  or tool does is checked by reading the code in review.
- Relevo is independent: its API is read by any client with a read token. Do not describe another
  product as its reader or its interface.

<!-- english-gate:start -->
## Language
Write everything technical in English: code, identifiers, comments, tests, commit messages, PR titles and bodies,
branch names, technical docs, config, persisted data (keys, enums, states, file names), internal paths, logs and errors
the end user does not see, and prompts or tool fields for LLM agents. Only what an end user reads is in Spanish: the
UI, notifications, reports. To cite Spanish UI text in English, put it between «», e.g.
`// The card says «Todo correcto» when nothing is broken`. A prompt for an agent whose output a person reads says so
explicitly: "Write in Spanish everything a person will read". The English gate (`.english-gate/`) enforces this in CI
and before each commit; its config lists the interface files, the excluded paths and the proper nouns.
<!-- english-gate:end -->
