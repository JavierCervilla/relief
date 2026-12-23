// RELE-93, round 2 · adversarial pass on what ci.yml promises: a key in a tracked text file, or added and deleted later,
// turns the security job red, its log says only where the key is, and hidden Unicode turns the agent-config job red.
// It runs the commands ci.yml has, read from it, in throwaway repositories. Every credential is random and made at run time.
// The cases under «fix-forward» expect today's failure: the day one is fixed its test goes red, and the wrapper goes away.
//
// Needs gitleaks for the scan cases: without it they skip, unless REQUIRE_GITLEAKS=1.
// Run: REQUIRE_GITLEAKS=1 node --test .claude/skills/security-gate/tests/ci-secrets.adversarial-r2.test.mjs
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
const UNICODE = "Hidden Unicode in every tracked file and its name (hard gate)";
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
  const temp = mkdtempSync(join(tmpdir(), "rele93-r2-runner-"));
  try {
    return spawnSync("bash", ["-e", "-c", stepCommand(name)], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, RUNNER_TEMP: temp, TMPDIR: temp },
    });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** A throwaway repository that tracks a copy of the gates. `add` commits a file and `drop` deletes it in another commit. */
function repo(t) {
  const dir = mkdtempSync(join(tmpdir(), "rele93-r2-"));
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

/** Whether a scan step says it found the token, so a step that breaks is not read as a red scan. */
const sees = (name, dir) => {
  const run = runStep(name, dir);
  return run.status === 1 && run.stdout.includes("github-pat");
};

const utf16 = (text) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);

// H1 · A6. `>` in Windows PowerShell 5 writes UTF-16 with a byte order mark.
test("control: the token in a UTF-8 file is seen, live and deleted", scans, (t) => {
  const { dir, add, drop } = repo(t);
  add("setup.txt", `GITHUB_TOKEN=${token()}\r\n`);
  assert.ok(sees(TREE, dir));
  drop("setup.txt");
  assert.ok(sees(HISTORY, dir));
});
test("H1: a token in a tracked UTF-16 text file turns the security job red", scans, (t) => {
  const { dir, add } = repo(t);
  add("setup.txt", utf16(`GITHUB_TOKEN=${token()}\r\n`));
  assert.ok(sees(TREE, dir) || sees(HISTORY, dir), "neither scan sees it");
});
test("H1: a token in a UTF-16 text file deleted later turns some step red", scans, (t) => {
  const { dir, add, drop } = repo(t);
  add("setup.txt", utf16(`GITHUB_TOKEN=${token()}\r\n`));
  drop("setup.txt");
  const codes = [TREE, HISTORY, UNICODE].map((step) => runStep(step, dir).status);
  assert.notDeepEqual(codes, [0, 0, 0], "the tree, the history and the Unicode steps are green");
});

// H2 · A12. The README says the history scan leaves out lockfiles, `.svg`, images and archives. These are none of them.
for (const path of ["scripts/bootstrap.js", "src/bootstrap-desk.js", "docs/javascript.json", "docs/go.mod"]) {
  test(`H2: a token in ${path}, added and deleted later, turns the history scan red`, scans, (t) => {
    const { dir, add, drop } = repo(t);
    add(path, `const t = "${token()}";\n`);
    assert.ok(sees(TREE, dir), "control: the tree scan sees it while it is there");
    drop(path);
    assert.ok(sees(HISTORY, dir), "the history scan does not see it");
  });
}

// E1 · A6. The two directional marks come along when text is copied from a chat, a calendar or a contact card.
for (const [name, mark] of [["U+200E", 0x200e], ["U+200F", 0x200f]]) {
  test(`E1: the invisible mark ${name} turns the hidden Unicode step red, in a file and in a name`, async (t) => {
    for (const [path, text] of [
      ["docs/a.md", `Call +34${String.fromCodePoint(mark)} 600\n`],
      [`docs/a${String.fromCodePoint(mark)}.md`, "clean\n"],
    ]) {
      const { dir, add } = repo(t);
      add(path, text);
      await assert.rejects(async () => {
        const run = runStep(UNICODE, dir);
        assert.notEqual(run.status, 0, `${name} passes`);
      }, { code: "ERR_ASSERTION" }, `fix-forward: ${name} is seen now, take the wrapper away`);
    }
  });
}

// E2 · A6. Only runs of 16 or more letters and digits are hidden, and `-` and `_` cut a key into shorter ones.
test("E2: a key with dashes in a file name is not printed", scans, async (t) => {
  const { dir, add } = repo(t);
  const pieces = [random(12), random(12), random(12)];
  add(`docs/sk-ant-api03-${pieces.join("-")}.md`, `token = ${token()}\n`);
  for (const step of [TREE, HISTORY]) {
    const run = runStep(step, dir);
    assert.equal(run.status, 1, "control: the token in the file is seen");
    await assert.rejects(async () => {
      for (const piece of pieces) assert.ok(!run.stdout.includes(piece), "a piece of the key is in the log");
    }, { code: "ERR_ASSERTION" }, "fix-forward: the name is hidden now, take the wrapper away");
  }
});

// Held: what looked like it would stop gitleaks' reader before the older commits, or lose a file, and does not.
test("held: a token deleted before a merge with a conflict, odd names and binaries is still seen", scans, (t) => {
  const { dir, add, drop } = repo(t);
  const git = (...args) => spawnSync("git", ["-C", dir, ...args]);
  add("notes.md", "base\n");
  add("setup.md", `GITHUB_TOKEN=${token()}\n`);
  drop("setup.md");
  git("checkout", "-q", "-b", "side");
  add("notes.md", "side\n");
  git("checkout", "-q", "main");
  add("notes.md", "main\n");
  assert.notEqual(git("merge", "-q", "side").status, 0, "control: the merge has a conflict");
  add("notes.md", "both\n");
  add("web/logo.png", randomBytes(20_000));
  add("docs/dise\u00f1o \"nuevo\".md", "clean");
  assert.ok(sees(HISTORY, dir));
});
