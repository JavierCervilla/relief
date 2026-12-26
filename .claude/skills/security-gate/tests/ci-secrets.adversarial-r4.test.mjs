// RELE-93, round 4 · adversarial pass on secret-scan.mjs: a key in a tracked text file, or added and deleted later, turns
// the security job red. A script that cuts contents into pieces hides what has to be read whole.
// It runs the commands ci.yml has, read from it, in throwaway repositories. Every credential is random and made at run time.
//
// Needs gitleaks: without it the cases skip, unless REQUIRE_GITLEAKS=1.
// Run: REQUIRE_GITLEAKS=1 node --test .claude/skills/security-gate/tests/ci-secrets.adversarial-r4.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const CI = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8").split("\n");
const GATES = ".claude/skills/security-gate";
const TREE = "Secrets in every tracked text file";
const HISTORY = "Secrets in the git history";
const NO_GITLEAKS = spawnSync("gitleaks", ["version"]).status !== 0;
const scans = { skip: NO_GITLEAKS && process.env.REQUIRE_GITLEAKS !== "1" && "gitleaks not installed" };

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const random = (n) => [...randomBytes(n)].map((x) => ALPHABET[x % ALPHABET.length]).join("");
const token = () => `ghp_${random(36)}`;

/** The `run: |` block of a step of ci.yml. */
function stepCommand(name) {
  const start = CI.indexOf(`      - name: ${name}`);
  assert.notEqual(start, -1, `ci.yml has no step «${name}»`);
  const end = CI.findIndex((line, i) => i > start && /^ {0,6}\S/.test(line));
  const lines = CI.slice(start, end);
  return lines.slice(lines.indexOf("        run: |") + 1).join("\n");
}

function runStep(name, dir) {
  const temp = mkdtempSync(join(tmpdir(), "rele93-r4-runner-"));
  try {
    const run = spawnSync("bash", ["-e", "-c", stepCommand(name)], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, RUNNER_TEMP: temp, TMPDIR: temp },
    });
    assert.ok(run.status === 0 || run.status === 1, `the scan did not run: ${run.status} ${run.stderr}`);
    return run;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
const both = (dir) => [TREE, HISTORY].map((step) => runStep(step, dir).status);

/** A throwaway repository that tracks a copy of the gates. `add` commits a file and `drop` deletes it in another commit. */
function repo(t) {
  const dir = mkdtempSync(join(tmpdir(), "rele93-r4-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-C", dir, ...args], { stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "qa@example.com");
  git("config", "user.name", "qa");
  git("config", "commit.gpgsign", "false");
  for (const path of ["presets", "scripts"]) {
    cpSync(join(ROOT, GATES, path), join(dir, GATES, path), { recursive: true });
  }
  const add = (path, content) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
    git("add", "-A", "-f");
    git("commit", "-q", "-m", `Add ${path}`);
  };
  const drop = (path) => {
    git("rm", "-q", path);
    git("commit", "-q", "-m", `Drop ${path}`);
  };
  return { dir, add, drop };
}

/** Red live, and red in the history once it is deleted. */
function seen(t, path, content) {
  const { dir, add, drop } = repo(t);
  add(path, content);
  const live = both(dir);
  drop(path);
  assert.deepEqual([live, both(dir)], [[1, 1], [0, 1]], "[tree, history], live and then deleted");
}

// H1 · A5. The rule for private keys asks for the first and the last line of the block, and they fall in different pieces.
// `gpg --export-secret-keys -a` writes one block with every key of the keyring, its photos and its signatures.
const label = `PGP ${"PRIVATE"} KEY BLOCK`;
const pgp = (bytes) => {
  const body = Array.from({ length: Math.ceil(bytes / 65) }, () => random(64)).join("\n");
  return `-----BEGIN ${label}-----\n\n${body}\n=${random(4)}\n-----END ${label}-----\n`;
};
const notes = (bytes) => "a line of the notes\n".repeat(Math.ceil(bytes / 20));
test("control: a PGP private key of 7 kB is seen, live and deleted", scans, (t) => {
  seen(t, "backup/key.asc", pgp(7_000));
});
for (const [name, content] of [
  ["of 94 kB, a key with a photo", () => pgp(94_000)],
  ["of 140 kB, a whole keyring", () => pgp(140_000)],
  ["of 20 kB after 62 kB of text", () => notes(62_000) + pgp(20_000)],
]) {
  test(`H1: a PGP private key ${name}, is seen, live and deleted`, scans, (t) => seen(t, "backup/key.asc", content()));
}

// H3 · A5. The words that say a value is made up (`false` in any case is one of gitleaks's own) are looked for in the whole
// key, so a long one that holds those letters by chance was not seen: about one in 200 of 140 kB, which is how CI met it.
const holding = (word, end) => {
  const lines = Array.from({ length: 40 }, () => random(64));
  lines[20] = `${lines[20].slice(0, 20)}${word}${lines[20].slice(20 + word.length)}`;
  const kind = `${"PRIVATE"} KEY`;
  return `-----BEGIN ${kind}-----\n${lines.join("\n")}\n-----END ${kind}-----${end}`;
};
test("H3: a private key that holds a word of the allowlist is seen, live and deleted", scans, (t) => {
  for (const word of ["fAlSe", "EXAMPLE", "pLaceHolder"]) seen(t, "deploy/key.pem", holding(word, "\n"));
});
test("H3: a key marked `gitleaks:allow` is still allowed", scans, (t) => {
  const { dir, add } = repo(t);
  add("docs/key.pem", holding("fAlSe", " gitleaks:allow\n"));
  assert.deepEqual(both(dir), [0, 0]);
});

// H2 · A5. gitleaks decodes base64, and a piece that starts inside a group of four characters decodes to noise. A bundler
// writes an inline source map like this: one line, with the source and its keys in it.
const bundle = (before, after, first) => {
  const code = (bytes) => "const lorem = ipsum(dolor);\n".repeat(Math.ceil(bytes / 28));
  const map = JSON.stringify({ version: 3, sourcesContent: [`${code(before)}const t = "${token()}";\n${code(after)}`] });
  return `${first}\n//# sourceMappingURL=data:application/json;base64,${Buffer.from(map).toString("base64")}\n`;
};
test("control: a token in a short inline source map is seen, live and deleted", scans, (t) => {
  seen(t, "web/app.js", bundle(1_000, 1_000, "let x;"));
});
// Four lengths of the first line: the piece starts at each of the four places of a group.
for (const first of ["let x;", "let xy;", "let xyz;", "let wxyz;"]) {
  test(`H2: a token in a long inline source map after «${first}» is seen, live and deleted`, scans, (t) => {
    seen(t, "web/app.js", bundle(100_000, 90_000, first));
  });
}

// E1 · A12. Two keys on a line, as in any one-line JSON, are one finding with one mark: who allows the made-up one after
// reading it allows the real one too, and nothing says there were two.
test("E1: the log counts two tokens on one line as two", scans, (t) => {
  const { dir, add, drop } = repo(t);
  add("fixtures/data.json", `{"a":"${token()}","b":"${token()}"}\n`);
  drop("fixtures/data.json");
  const run = runStep(HISTORY, dir);
  assert.equal(run.status, 1, "control: the line is seen");
  assert.match(run.stdout, /, 2 findings\./);
});
