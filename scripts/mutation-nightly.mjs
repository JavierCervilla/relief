#!/usr/bin/env node
/**
 * The nightly battery's helpers (RELE-62). On a PR the battery runs only what the diff can affect;
 * every night .github/workflows/mutation-nightly.yml runs all of it on main and, when it is red,
 * bisects the commits since the last green night to name the one that let a mutation survive.
 *
 *   node scripts/mutation-nightly.mjs ids <log>...   the survivors of the shards' logs, comma separated
 *   node scripts/mutation-nightly.mjs probe <ids>    `git bisect run` step: 0 good, 1 bad, 125 skip
 *
 * `probe` runs from a copy outside the tree, since bisect checks out commits that may not have it.
 */

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Survivors, timeouts and broken anchors, in order of first sight, each once. */
export function survivorIds(logs) {
  const ids = logs.flatMap((log) => [...log.matchAll(/^✗ ([A-Z]+\d+)(?:: | {2}(?:SOBREVIVE|TIMEOUT))/gm)].map((m) => m[1]));
  return [...new Set(ids)];
}

/** What `git bisect run` makes of the battery's exit: caught is good, a survivor bad, anything else skip. */
export const bisectExit = (status) => (status === 0 ? 0 : status === 1 ? 1 : 125);

function main([command, ...args]) {
  if (command === "ids") {
    console.log(survivorIds(args.map((file) => readFileSync(file, "utf8"))).join(","));
    return 0;
  }
  if (command === "probe" && args.length === 1) {
    // With its baseline: a candidate whose suite is red exits 2, a skip, never «good» (RELE-67).
    const run = spawnSync("node", ["scripts/mutate.mjs", `--only=${args[0]}`], { stdio: "inherit" });
    return bisectExit(run.status);
  }
  console.error("usage: mutation-nightly.mjs ids <log>... | probe <ids>");
  return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(main(process.argv.slice(2)));
