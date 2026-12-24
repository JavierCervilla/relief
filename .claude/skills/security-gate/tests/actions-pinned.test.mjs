// RELE-93 · every external action is pinned to a full commit, with its version in a comment, so nobody can change it under
// us by moving a tag. It reads the workflows and composite actions of this repo.
// An action of the repo itself (`uses: ./…`) takes no commit, and a docker image takes a digest.
//
// Run: node --test .claude/skills/security-gate/tests/actions-pinned.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const SOURCES = [".github/**/*.yml", ".github/**/*.yaml"];
// `uses` as a YAML key, plain or quoted, in a block or a flow mapping.
const USES = /(?:^|[\s{,])(["']?)uses\1\s*:(?=\s|$)\s*(.*)$/;
const PINNED = /^(["']?)[\w.-]+\/[\w./-]+@[0-9a-f]{40}\1(\s*[,}].*)? +# v\d+(\.\d+)*\s*$/;
const LOCAL = /^(["']?)\.\/[^\s"']+\1\s*([,}#].*)?$/;
const IMAGE = /^(["']?)docker:\/\/[^\s"']+@sha256:[0-9a-f]{64}\1\s*([,}#].*)?$/;

/** The `uses:` lines of a text that are neither pinned, nor local, nor an image with its digest. */
function unpinned(text) {
  return text.split("\n").filter((line) => {
    if (/^\s*#/.test(line)) return false;
    const m = USES.exec(line);
    return m !== null && ![PINNED, LOCAL, IMAGE].some((ok) => ok.test(m[2]));
  });
}

const FILES = execFileSync("git", ["-C", ROOT, "ls-files", "-z", "--", ...SOURCES.map((s) => `:(glob)${s}`)], {
  encoding: "utf8",
}).split("\0").filter(Boolean);

test("every external action of the workflows is pinned to a commit", () => {
  const found = FILES.flatMap((f) => unpinned(readFileSync(join(ROOT, f), "utf8")).map((l) => `${f}: ${l.trim()}`));
  assert.deepEqual(found, []);
});

test("it reads the workflows, and they use actions", () => {
  assert.ok(FILES.includes(".github/workflows/ci.yml"));
  assert.match(readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8"), /uses: \S+@[0-9a-f]{40} # v/);
});

const SHA = "fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09";
test("self-test: what is not pinned is caught, in every way to write it", () => {
  for (const line of [
    "      - uses: actions/checkout@v5",
    "      - uses: actions/checkout@main # v5.1.0",
    `      - uses: actions/checkout@${SHA}`,
    `      - uses: actions/checkout@${SHA.slice(0, 12)} # v5.1.0`,
    "        uses: 'actions/checkout@v5'",
    '      - "uses": actions/checkout@v5',
    "      - { uses: actions/checkout@v5, with: { fetch-depth: 0 } }",
    "      - {name: x, uses: actions/checkout@v5}",
    "      - uses: docker://alpine:3.20",
    "      - uses: actions/checkout",
    "      - uses:",
  ]) assert.deepEqual(unpinned(line), [line]);
});

test("self-test: a pinned action, a local one, a digest and a comment pass", () => {
  assert.deepEqual(unpinned([
    `      - uses: actions/checkout@${SHA} # v5.1.0`,
    `      - uses: "actions/checkout@${SHA}" # v5.1.0`,
    `      - { uses: actions/checkout@${SHA}, with: { fetch-depth: 0 } } # v5.1.0`,
    `      - uses: owner/repo/path/action@${SHA} # v1`,
    "      - uses: ./.github/actions/setup",
    `      - uses: docker://alpine@sha256:${"a".repeat(64)}`,
    "      # - uses: actions/checkout@v5",
  ].join("\n")), []);
});
