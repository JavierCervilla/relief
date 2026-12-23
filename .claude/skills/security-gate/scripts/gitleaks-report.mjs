#!/usr/bin/env node
// gitleaks-report.mjs <report.json> · RELE-93. Says where gitleaks found each secret and nothing else. The log of a public
// repo is public, and `gitleaks --verbose --redact` hides only the value it caught: the rest of the line, with another
// key or the tail of a password in it, is printed. A piece of the path that looks like a key is hidden too.
// The verdict is gitleaks' exit code, not this script's.
import { readFileSync } from "node:fs";

const KEY_LIKE = /(?=[A-Za-z]*\d)(?=\d*[A-Za-z])[A-Za-z0-9]{16,}/g;

let findings;
try {
  findings = JSON.parse(readFileSync(process.argv[2], "utf8"));
} catch {
  console.log("gitleaks left no report.");
  process.exit(0);
}
for (const { RuleID, File, StartLine, Commit } of findings ?? []) {
  // JSON.stringify: a line end in a file name does not start a line of the log.
  const path = JSON.stringify(File.replace(/\.txt$/, Commit ? "$&" : "").replace(KEY_LIKE, "[hidden]"));
  console.log(`${RuleID} · ${path} line ${StartLine}${Commit ? ` · commit ${Commit}` : ""}`);
}
