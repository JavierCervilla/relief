// RELE-93 · what the secret scans and the hidden-Unicode step of ci.yml promise, tested by running the commands ci.yml
// has, read from it, in throwaway repositories. Adapted from AgenticFramework (T-685).
// Every credential is random and built at run time: none is real and none is written in this file.
//
// Needs gitleaks: without it the scan cases skip. The `security` job runs this file with REQUIRE_GITLEAKS=1, where its
// absence is a failure.
//
// Run: node --test .claude/skills/security-gate/tests/ci-secrets.test.mjs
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
const REQUIRE = process.env.REQUIRE_GITLEAKS === "1";
const NO_GITLEAKS = spawnSync("gitleaks", ["version"]).status !== 0;
const scans = { skip: NO_GITLEAKS && !REQUIRE && "gitleaks not installed" };

test("REQUIRE_GITLEAKS=1 demands gitleaks 8.30.0", { skip: !REQUIRE }, () => {
  const run = spawnSync("gitleaks", ["version"], { encoding: "utf8" });
  assert.equal(run.stdout?.trim(), "8.30.0");
});

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const random = (n) => [...randomBytes(n)].map((x) => ALPHABET[x % ALPHABET.length]).join("");
const hex64 = () => `0x${randomBytes(32).toString("hex")}`;
const token = () => `ghp_${random(36)}`;

/** The lines of the step `name` of ci.yml, up to the next step or job. */
function stepLines(name) {
  const start = CI.indexOf(`      - name: ${name}`);
  assert.notEqual(start, -1, `ci.yml has no step «${name}»`);
  const end = CI.findIndex((line, i) => i > start && /^ {0,6}\S/.test(line));
  return CI.slice(start, end);
}

/** The `run` of a step of ci.yml. */
function stepCommand(name) {
  const lines = stepLines(name);
  const run = lines.findIndex((line) => line.startsWith("        run: "));
  const inline = lines[run].slice("        run: ".length);
  return inline === "|" ? lines.slice(run + 1).join("\n") : inline;
}

/** A throwaway repository that tracks a copy of the gates, as this one does. */
function repo(t) {
  const dir = mkdtempSync(join(tmpdir(), "rele93-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-C", dir, ...args], { stdio: "pipe", encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "qa@example.com");
  git("config", "user.name", "qa");
  git("config", "commit.gpgsign", "false");
  for (const path of [`${GATES}/presets`, `${GATES}/scripts`]) {
    cpSync(join(ROOT, path), join(dir, path), { recursive: true });
  }
  const put = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const save = (message) => {
    git("add", "-A", "-f");
    git("commit", "-q", "--allow-empty", "-m", message);
  };
  const drop = (path) => {
    git("rm", "-q", path);
    git("commit", "-q", "-m", `Drop ${path}`);
  };
  save("Start");
  return { dir, git, put, save, drop };
}

function runStep(name, dir) {
  const temp = mkdtempSync(join(tmpdir(), "rele93-runner-"));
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

/** Exit code of a scan step: 1 means gitleaks found a secret. */
function scan(name, dir) {
  const run = runStep(name, dir);
  assert.ok(run.status === 0 || run.status === 1, `gitleaks did not run: ${run.status} ${run.stderr}`);
  return run.status;
}
const history = (dir) => scan(HISTORY, dir);

const SECRETS = {
  "GitHub token (control)": ["setup.md", () => `GITHUB_TOKEN=${token()}`],
  "Anthropic API key": ["setup.md", () => `ANTHROPIC_API_KEY=sk-ant-api03-${random(93)}AA`],
  "OpenAI project key": ["setup.md", () => `OPENAI_API_KEY=sk-proj-${random(74)}${"T3Blbk"}${"FJ"}${random(74)}`],
  "Claude OAuth token": ["setup.md", () => `TOKEN=sk-ant-oat01-${random(93)}AA`],
  "Claude refresh token": ["setup.md", () => `TOKEN=sk-ant-ort01-${random(93)}AA`],
  "Telegram token under any name": ["setup.md", () => `BOT_TOKEN=7123456789:AA${random(33)}`],
  "Telegram token in an API URL": ["a.sh", () => `curl https://api.telegram.org/bot7123456789:AA${random(33)}/getMe`],
  "database password": ["setup.md", () => `DATABASE_URL=postgres://app:${random(20)}@db.example.com/app`],
  "database password with a slash": ["setup.md", () => `DB=mysql://app:${random(10)}/${random(10)}@db.example.com/a`], // gitleaks:allow (made at run time)
  "wallet key": ["bot.ts", () => `const privateKey: Hex = "${hex64()}";`],
  "wallet key without 0x": ["setup.md", () => `DEPLOYER_PK=${hex64().slice(2)}`],
};
for (const [name, [file, text]] of Object.entries(SECRETS)) {
  test(`secrets: a ${name} turns both scans red, and the history one after its deletion too`, scans, (t) => {
    const { dir, put, save, drop } = repo(t);
    put(`docs/${file}`, `${text()}\n`);
    save("Add the setup");
    assert.equal(scan(TREE, dir), 1, "the tree scan does not see it");
    drop(`docs/${file}`);
    assert.equal(scan(TREE, dir), 0, "control: the tree is clean again");
    assert.equal(history(dir), 1, "the history scan does not see it");
  });
}

// Joined at run time: written whole here, the scan would report this file.
const url = (password) => ["postgresql://app:", password, "@localhost/app"].join("");
const NOT_SECRETS = {
  "a placeholder": url("YOUR_PASSWORD"),
  "a shell variable": url("$DB_PASSWORD"),
  "a template variable": url("${process.env.DB_PASSWORD}"),
  "a cut token": "CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-...",
  "a public key": `export const publicKey = "${hex64()}";`,
  "a transaction hash": `TX_HASH=${hex64()}`,
  "a file checksum": `${hex64().slice(2)}  wallet.tgz`,
};
for (const [name, text] of Object.entries(NOT_SECRETS)) {
  test(`secrets: ${name} is not a secret`, scans, (t) => {
    const { dir, put, save } = repo(t);
    put("setup.md", `${text}\n`);
    save("Add the setup");
    assert.equal(scan(TREE, dir), 0);
    assert.equal(history(dir), 0);
  });
}

// Every way to write a secret that round 1 of the Guardián found missed, and its neighbours, against the ways to write no
// secret at all. One file per case and one scan for all of them: the report names the files it stops at.
const pw = () => `${random(8)}7q${random(8)}`;
const at = (password, scheme = "postgres") => `${scheme}://app:${password}@db.example.com/app`;
const wallet = (open, indent, key, close) => `${open}\n${" ".repeat(indent)}"${key}",\n${close}`;
const SEEN = {
  "compose default": () => at(`\${DB_PASSWORD:-${pw()}}`),
  "shell default without a colon": () => at(`\${DB_PASSWORD-${pw()}}`),
  "redis default": () => at(`\${REDIS_PASSWORD:-${pw()}}`, "redis"),
  "?? fallback": () => at(`\${process.env.DB_PASSWORD ?? "${pw()}"}`),
  "|| fallback": () => at(`\${process.env.DB_PASSWORD || '${pw()}'}`),
  "python fallback": () => `f"${at(`{os.getenv('PW', '${pw()}')}`)}"`,
  "text after a variable": () => at(`\${PREFIX}${pw()}`),
  "raw @": () => at(`P@${pw()}`),
  "two raw @": () => at(`${pw()}@x@${pw()}`),
  "a slash": () => at(`${pw()}/${pw()}`),
  "a placeholder word before a raw @": () => at(`password@${pw()}`),
  "default with no URL": () => `POSTGRES_PASSWORD: \${POSTGRES_PASSWORD:-${pw()}}`,
  "wallet, indent 2": () => wallet("accounts: [", 2, hex64(), "]"),
  "wallet, indent 24": () => wallet("accounts: [", 24, hex64(), "]"),
  "wallet, tabs": () => `privateKeyToAccount(\n\t\t\t"${hex64()}",\n)`,
  "wallet, CRLF": () => `privateKeyToAccount(\r\n      "${hex64()}",\r\n)`,
  "wallet without 0x": () => wallet("privateKey: (", 10, hex64().slice(2), ")"),
  "Claude session key": () => `SESSION=sk-ant-sid01-${random(93)}AA`,
};
const UNSEEN = {
  "plain variable": () => at("${DB_PASSWORD}"),
  "variable with an error": () => at("${DB_PASSWORD:?set DB_PASSWORD}"),
  "variable with an empty default": () => at('${process.env.DB_PASSWORD ?? ""}'),
  "variable with another as default": () => at("${DB_PASSWORD:-${OTHER_PASSWORD}}"),
  "variable with a word as default": () => at("${DB_PASSWORD:-changeme}"),
  "function of a variable": () => at("${encodeURIComponent(password)}"),
  "python environment": () => at("{os.environ['DB_PASSWORD']}"),
  "helm value": () => at("{{ .Values.password }}"),
  "ruby": () => at("#{password}"),
  "kubernetes": () => at("$(DB_PASSWORD)"),
  "python format": () => at("%(password)s"),
  "local login": () => "postgresql://agentic:agentic@localhost:5432/app",
  "words as a default with no URL": () => "POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-change-me}",
};
test("secrets: every way to write one is seen, and no way to write none", scans, (t) => {
  const { dir, put, save } = repo(t);
  const cases = [...Object.entries(SEEN), ...Object.entries(UNSEEN)];
  cases.forEach(([, text], i) => put(`cases/${i}.txt`, `x\n${text()}\n`));
  save("Add the cases");
  for (const step of [TREE, HISTORY]) {
    const run = runStep(step, dir);
    const files = new Set([...run.stdout.matchAll(/cases\/(\d+)\.txt/g)].map((m) => Number(m[1])));
    const found = cases.filter((_, i) => files.has(i)).map(([name]) => name);
    assert.deepEqual(found, Object.keys(SEEN), step);
  }
});

test("secrets: a red scan names the file and never prints the secret", scans, (t) => {
  const { dir, put, save } = repo(t);
  const secret = token();
  put("docs/setup.md", `GITHUB_TOKEN=${secret}\n`);
  save("Add it");
  for (const step of [TREE, HISTORY]) {
    const run = runStep(step, dir);
    assert.match(run.stdout, /docs\/setup\.md/);
    assert.ok(!(run.stdout + run.stderr).includes(secret), "the secret is in the log");
  }
});

test("history: a pull request's key, added and deleted in it, is seen from GitHub's merge commit", scans, (t) => {
  const { dir, git, put, save, drop } = repo(t);
  git("checkout", "-q", "-b", "feature");
  put("b.md", `token = ${token()}\n`);
  save("Add b");
  drop("b.md");
  // GitHub checks out a merge commit: first parent the base, second the head of the PR.
  git("checkout", "-q", "--detach", "main");
  git("merge", "-q", "--no-ff", "-m", "PR merge", "feature");
  assert.equal(scan(TREE, dir), 0, "control: the tree is clean");
  assert.equal(history(dir), 1);
});

test("history: an object git cannot read is red", scans, (t) => {
  const { dir, git, put, save } = repo(t);
  put("a.md", "one\n");
  save("Add a");
  const blob = git("rev-parse", "HEAD:a.md");
  put("a.md", "two\n");
  save("Change a");
  assert.equal(history(dir), 0, "control: the history is clean");
  rmSync(join(dir, ".git/objects", blob.slice(0, 2), blob.slice(2)));
  const run = runStep(HISTORY, dir);
  assert.equal(run.status, 2, "a history git cannot read passes");
});

test("the made-up credentials of relief's tests pass, and a value that only starts like one does not", scans, (t) => {
  const { dir, put, save } = repo(t);
  const known = `ghs_${"0123456789abcdefghij"}`;
  put("known.md", `TOKEN = "${known}"\nTOKEN = "${known}ABCDEFGHIJ"\n`);
  save("Add the known ones");
  assert.deepEqual([scan(TREE, dir), history(dir)], [0, 0]);
  put("other.md", `TOKEN = "${known}${random(16)}"\n`);
  save("Add another");
  assert.deepEqual([scan(TREE, dir), history(dir)], [1, 1]);
});

test("history: a key added inside a merge commit and deleted later", scans, (t) => {
  const { dir, git, put, save, drop } = repo(t);
  git("checkout", "-q", "-b", "side");
  put("b.md", "b\n");
  save("b");
  git("checkout", "-q", "main");
  put("c.md", "c\n");
  save("c");
  git("merge", "-q", "--no-ff", "--no-commit", "side");
  put("d.md", `token = ${token()}\n`);
  save("Merge side");
  drop("d.md");
  assert.equal(history(dir), 1);
});

test("history: a key in a file marked -diff and deleted later", scans, (t) => {
  const { dir, put, save, drop } = repo(t);
  put(".gitattributes", "*.md -diff\n");
  put("setup.md", `token = ${token()}\n`);
  save("Add the setup");
  drop("setup.md");
  assert.equal(history(dir), 1);
});

test("history: a git that always colours its output does not blind the scan", scans, (t) => {
  const { dir, git, put, save } = repo(t);
  put("setup.md", `token = ${token()}\n`);
  save("Add the setup");
  git("config", "color.ui", "always");
  assert.equal(history(dir), 1);
});

// Stands in for ssh-keygen when git signs: the last argument is the file to sign.
const FAKE_SIGNER = `#!/bin/sh
for file in "$@"; do :; done
printf '%s\\n' "-----BEGIN SSH SIGNATURE-----" "ZmFrZQ==" "-----END SSH SIGNATURE-----" > "$file.sig"
`;
test("history: a git that shows signatures in its log does not blind the scan", scans, (t) => {
  const { dir, git, put, save } = repo(t);
  const signer = join(dir, ".git/signer.sh");
  writeFileSync(signer, FAKE_SIGNER, { mode: 0o755 });
  git("config", "gpg.format", "ssh");
  git("config", "gpg.ssh.program", signer);
  git("config", "user.signingkey", signer);
  git("config", "commit.gpgsign", "true");
  put("setup.md", `token = ${token()}\n`);
  save("Add the setup");
  git("config", "log.showSignature", "true");
  assert.equal(history(dir), 1);
});

for (const path of [".env.example", "tests/api.test.ts", "dist/server.mjs", "coverage/run.json"]) {
  test(`secrets: a GitHub token in ${path} is seen by both scans`, scans, (t) => {
    const { dir, put, save } = repo(t);
    put(path, `GITHUB_TOKEN=${token()}\n`);
    save("Add it");
    assert.deepEqual([scan(TREE, dir), history(dir)], [1, 1]);
  });
}

test("secrets: a file marked export-ignore is still a tracked file for the tree scan", scans, (t) => {
  const { dir, put, save } = repo(t);
  put(".gitattributes", "docs export-ignore\n");
  put("docs/setup.md", `GITHUB_TOKEN=${token()}\n`);
  save("Add it");
  assert.equal(scan(TREE, dir), 1);
});

// The log of a public repo is public: what is around a caught value must not be printed either.
const LEAKY = {
  "two tokens on a line": () => { const v = [token(), token()]; return [`a = ${v[0]} b = ${v[1]}`, v]; },
  "two defaults on a line": () => {
    const v = [random(12), random(12)];
    return [`A: \${DB_PASSWORD:-${v[0]}} B: \${API_TOKEN:-${v[1]}}`, v];
  },
  "a password with a slash and a raw @": () => {
    const v = [random(12), random(12)];
    return [`DB=postgres://app:${v[0]}/x@${v[1]}@db.example.com/app`, v]; // gitleaks:allow (made at run time)
  },
};
for (const [name, make] of Object.entries(LEAKY)) {
  test(`secrets: the log of a red scan prints no piece of ${name}`, scans, (t) => {
    const { dir, put, save } = repo(t);
    const [text, values] = make();
    put("docs/setup.md", `${text}\n`);
    save("Add it");
    for (const step of [TREE, HISTORY]) {
      const run = runStep(step, dir);
      assert.equal(run.status, 1, step);
      assert.match(run.stdout, /"docs\/setup\.md" line 1/);
      for (const v of values) {
        for (let i = 0; i + 6 <= v.length; i++) {
          assert.ok(!(run.stdout + run.stderr).includes(v.slice(i, i + 6)), `${step}: a piece of a value is in the log`);
        }
      }
    }
  });
}

test("secrets: a key in a file name is not printed", scans, (t) => {
  const { dir, put, save } = repo(t);
  const secret = random(36);
  put(`docs/ghp_${secret}.md`, `token = ${token()}\n`);
  save("Add it");
  for (const step of [TREE, HISTORY]) {
    const run = runStep(step, dir);
    assert.equal(run.status, 1);
    assert.ok(!(run.stdout + run.stderr).includes(secret), step);
  }
});

// Names that gitleaks, or the preset, leaves unread, one or two for each kind.
const SKIPPED_NAMES = [
  "web/package-lock.json", "deno.lock", "go.sum", "docs/go.mod", "docs/logo.svg", "docs/a.docx", "docs/a.bin",
  "docs/javascript.json", "public/jquery.min.js", "src/bootstrap-desk.js", "docs/swagger-ui.js", "gradlew", "mvnw",
  "node_modules/x/a.js", "bower_components/a.js", ".next/a.js", "env/lib/a.py", "lib/python3.12/a.py",
  "vendor/bundle/a.rb", "a-1.0.dist-info/METADATA", "gitleaks.toml", "presets/gitleaks.toml", "__pycache__/a.pyc",
  "verification-metadata.xml",
];
/** The indexes of the `name(i)` files that a scan step names. */
function reported(step, dir, pattern) {
  const run = runStep(step, dir);
  assert.equal(run.status, 1, run.stdout + run.stderr);
  return new Set([...run.stdout.matchAll(pattern)].map((m) => m[1]));
}
test("secrets: a GitHub token is seen under any file name, live and deleted", scans, (t) => {
  const { dir, git, put, save } = repo(t);
  for (const path of SKIPPED_NAMES) put(path, `x = "${token()}"\n`);
  save("Add them");
  const names = /^github-pat · "([^"]+)" line 1 /gm;
  assert.deepEqual(reported(TREE, dir, names), new Set(SKIPPED_NAMES));
  git("rm", "-q", "-r", ...SKIPPED_NAMES);
  save("Drop them");
  assert.equal(scan(TREE, dir), 0, "control: the tree is clean again");
  assert.deepEqual(reported(HISTORY, dir, names), new Set(SKIPPED_NAMES));
});

const wide = (text, size, swap) => {
  const out = Buffer.alloc(text.length * size);
  [...text].forEach((c, i) => out.writeUInt8(c.charCodeAt(0), i * size + (swap ? size - 1 : 0)));
  return out;
};
const ENCODINGS = {
  "UTF-16 LE with a mark": (text) => Buffer.concat([Buffer.from([0xff, 0xfe]), wide(text, 2)]),
  "UTF-16 BE with a mark": (text) => Buffer.concat([Buffer.from([0xfe, 0xff]), wide(text, 2, true)]),
  "UTF-16 LE": (text) => wide(text, 2),
  "UTF-16 BE": (text) => wide(text, 2, true),
  "UTF-32 LE": (text) => wide(text, 4),
  "text that starts like a program": (text) => Buffer.from(`MZ${text}`),
  "text that starts like a rich text file": (text) => Buffer.from(`{\\rtf${text}`),
  "text that starts like a PDF": (text) => Buffer.from(`%PDF-1.7${text}`),
  "text with a tar mark inside": (text) => Buffer.from(`${"x".repeat(256)}ustar${text}`),
  "text with a DICOM mark inside": (text) => Buffer.from(`${"x".repeat(127)}DICM${text}`),
  "text with a NUL byte": (text) => Buffer.from(`a\0${text}`),
};
for (const [name, encode] of Object.entries(ENCODINGS)) {
  test(`secrets: a GitHub token in ${name} is seen, live and deleted`, scans, (t) => {
    const { dir, put, save, drop } = repo(t);
    put("setup.txt", encode(`\nGITHUB_TOKEN=${token()}\n`));
    save("Add it");
    for (const step of [TREE, HISTORY]) assert.match(runStep(step, dir).stdout, /^github-pat · "setup\.txt" line 2 /m);
    drop("setup.txt");
    assert.deepEqual([scan(TREE, dir), history(dir)], [0, 1]);
  });
}

test("secrets: a rule of gitleaks for one kind of file still sees it", scans, (t) => {
  const { dir, put, save, drop } = repo(t);
  const value = Buffer.from(random(30)).toString("base64");
  put("deploy/secret.yaml", `apiVersion: v1\nkind: Secret\nmetadata:\n  name: x\ndata:\n  password: ${value}\n`);
  save("Add it");
  assert.match(runStep(TREE, dir).stdout, /kubernetes-secret-yaml · "deploy\/secret\.yaml"/);
  drop("deploy/secret.yaml");
  assert.match(runStep(HISTORY, dir).stdout, /kubernetes-secret-yaml/);
});

test("secrets: in a long file every token is seen once, on its line, wherever the reader cuts", scans, (t) => {
  const { dir, put, save } = repo(t);
  // One case with short lines and one with a single line, with a token about every 3 kB.
  const filler = (n) => "lorem ipsum ".repeat(Math.ceil(n / 12)).slice(0, n);
  const lines = Array.from({ length: 6000 }, (_, i) => (i % 50 === 0 ? `t = ${token()}` : filler(60)));
  put("lines.txt", `${lines.join("\n")}\n`);
  save("Add the lines");
  const run = runStep(TREE, dir);
  const at = [...run.stdout.matchAll(/^github-pat · "lines\.txt" line (\d+) /gm)].map((m) => Number(m[1]));
  assert.deepEqual(at.sort((a, b) => a - b), lines.flatMap((text, i) => (text.startsWith("t = ") ? [i + 1] : [])));
  for (const edge of [64_000, 65_516, 80_000, 81_900, 99_980, 100_000, 131_050, 147_440]) {
    const other = repo(t);
    other.put("one.txt", `${filler(edge)} ${token()} ${filler(60_000)}\n`);
    other.save("Add it");
    assert.deepEqual([scan(TREE, other.dir), history(other.dir)], [1, 1], `a token at byte ${edge}`);
  }
});

// What stands between two values must stay between them: many rules ask for a word boundary.
const aws = () => `AWS_ACCESS_KEY_ID=AKIA${Array.from(randomBytes(16), (x) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[x % 32]).join("")}`;
const APART = {
  "an AWS key between NUL bytes": () => Buffer.from(`A=1\0${aws()}\0B=2\0`),
  "an Anthropic key between NUL bytes": () => Buffer.from(`A=1\0KEY=sk-ant-api03-${random(93)}AA\0B=2\0`),
  "an AWS key in UTF-16 next to a letter made of two ASCII bytes": () => Buffer.from(`\u4e41${aws().slice(18)}\u4e41`, "utf16le"),
  "an AWS key in UTF-16 between NUL characters": () => Buffer.from(`A=1\0${aws()}\0B=2`, "utf16le"),
  "UTF-16 added at the end of a UTF-8 file": () => Buffer.concat([Buffer.from("odd\n"), Buffer.from(`\n${aws()}\n`, "utf16le")]),
  "UTF-16 added at an odd byte": () => Buffer.concat([Buffer.from("even\n"), Buffer.from(`\n${aws()}\n`, "utf16le")]),
};
for (const [name, content] of Object.entries(APART)) {
  test(`secrets: ${name}, seen live and deleted`, scans, (t) => {
    const { dir, put, save, drop } = repo(t);
    put("dump.txt", content());
    save("Add it");
    assert.equal(scan(TREE, dir), 1);
    drop("dump.txt");
    assert.deepEqual([scan(TREE, dir), history(dir)], [0, 1]);
  });
}

test("secrets: a copy under another name does not take the exception or lose the rule of the first", scans, (t) => {
  const generic = () => `{ "auth-token": "${randomBytes(32).toString("hex")}" }\n`;
  const kube = () => {
    const value = Buffer.from(random(30)).toString("base64");
    return `apiVersion: v1\nkind: Secret\nmetadata:\n  name: x\ndata:\n  password: ${value}\n`;
  };
  for (const [first, second, content, rule] of [
    [".living-canvas/lock.json", "z.json", generic(), "generic-api-key"],
    ["a.bin", "k.p12", randomBytes(200), "pkcs12-file"],
    ["a.txt", "s.yaml", kube(), "kubernetes-secret-yaml"],
  ]) {
    const { dir, git, put, save, drop } = repo(t);
    put(first, content);
    put(second, content);
    save("Add both");
    assert.ok(runStep(TREE, dir).stdout.includes(rule), `${second}, tree`);
    drop(second);
    assert.ok(runStep(HISTORY, dir).stdout.includes(rule), `${second}, history`);
    // The same content, renamed from one to the other in a later commit.
    const other = repo(t);
    other.put(first, content);
    other.save("Add it");
    other.git("mv", first, second);
    other.save("Rename it");
    other.drop(second);
    assert.ok(runStep(HISTORY, other.dir).stdout.includes(rule), `${second}, renamed`);
  }
});

test("secrets: what the log says to put in .gitleaksignore passes, and only that", scans, (t) => {
  const { dir, put, save, drop } = repo(t);
  put("setup.md", `{"a":"${token()}","b":"${token()}"}\n`);
  save("Add it");
  drop("setup.md");
  const marks = () => [...runStep(HISTORY, dir).stdout.matchAll(/ · (\w{40}:\S+)$/gm)].map((m) => m[1]);
  assert.equal(marks().length, 2);
  put(".gitleaksignore", `${marks()[0]}\n`);
  save("Allow one of the line");
  assert.equal(marks().length, 1, "the mark of one allows its neighbour");
  const [mark] = marks();
  put(".gitleaksignore", `${readFileSync(join(dir, ".gitleaksignore"), "utf8")}${mark}\n`);
  save("Allow it");
  assert.equal(history(dir), 0);
  put("setup.md", `t = ${token()}\n`);
  save("Add another");
  assert.deepEqual([scan(TREE, dir), history(dir)], [1, 1]);
});

test("secrets: gitleaks:allow passes its own line only, in a long file too", scans, (t) => {
  const { dir, put, save } = repo(t);
  const line = () => `t = "${token()}" # gitleaks:${"allow"} (made up)\n`;
  put("long.md", Array.from({ length: 3000 }, line).join(""));
  save("Add them");
  assert.deepEqual([scan(TREE, dir), history(dir)], [0, 0]);
  put("next.md", `${line()}t = "${token()}"\n`);
  save("Add another");
  assert.match(runStep(TREE, dir).stdout, /"next\.md" line 2 /);
});

test("secrets: the hashes of a canvas lock pass, and a GitHub token in it does not", scans, (t) => {
  const { dir, put, save } = repo(t);
  const lock = (value) => `{ "auth-token.tsx": "${value}" }\n`;
  put(".living-canvas/lock.json", lock(hex64().slice(2)));
  save("Stamp");
  assert.deepEqual([scan(TREE, dir), history(dir)], [0, 0]);
  put(".living-canvas/lock.json", lock(token()));
  save("Stamp again");
  assert.deepEqual([scan(TREE, dir), history(dir)], [1, 1]);
});

test("secrets: a gitleaks that finds nothing, not even the canary, is red", (t) => {
  const { dir } = repo(t);
  // Stands in for a gitleaks whose git failed: it says there is nothing and exits 0.
  const bin = join(dir, ".git/bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gitleaks"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  try {
    assert.equal(runStep(TREE, dir).status, 2);
  } finally {
    process.env.PATH = path;
  }
});

test("secrets: the git config of the machine changes nothing", scans, (t) => {
  const { dir, put, save } = repo(t);
  put("a.md", `t = ${token()}\n`);
  save("Add it");
  const config = join(dir, ".git/machine");
  writeFileSync(config, "[diff]\n external = true\n noprefix = true\n[color]\n ui = always\n[log]\n showRoot = false\n");
  process.env.GIT_CONFIG_GLOBAL = config;
  try {
    assert.deepEqual([scan(TREE, dir), history(dir)], [1, 1]);
  } finally {
    delete process.env.GIT_CONFIG_GLOBAL;
  }
});

test("history: a clone without the whole history is red", scans, (t) => {
  const { dir, git, put, save } = repo(t);
  put("a.md", "a\n");
  save("Add a");
  writeFileSync(join(dir, ".git/shallow"), `${git("rev-parse", "HEAD")}\n`);
  const run = runStep(HISTORY, dir);
  assert.equal(run.status, 2);
  assert.match(run.stdout, /shallow/);
});

const HIDDEN = String.fromCodePoint(0xe0041, 0xe0042);
const DOCUMENTS = {
  "a document in docs/": "docs/acme.md",
  "a file of the web": "web/src/a.ts",
  "a name with spaces": "docs/first brief.md",
  "a file in an assets folder": "docs/assets/notes.md",
  "a name that looks like an option": "--fix",
};
for (const [name, path] of Object.entries(DOCUMENTS)) {
  test(`hidden Unicode: ${name} turns the step red`, (t) => {
    const { dir, put, save } = repo(t);
    put(path, `Client brief${HIDDEN}\n`);
    save("Add it");
    const run = runStep(UNICODE, dir);
    assert.notEqual(run.status, 0);
    assert.match(run.stdout, /U\+E0041/);
  });
}

test("hidden Unicode: a file name turns the step red", (t) => {
  const { dir, put, save } = repo(t);
  put(`docs/acme${HIDDEN}.md`, "clean\n");
  save("Add it");
  const run = runStep(UNICODE, dir);
  assert.notEqual(run.status, 0);
  assert.match(run.stdout, /U\+E0041[\s\S]*Hidden text in a file name/);
});

test("hidden Unicode: clean files stay green", (t) => {
  const { dir, put, save } = repo(t);
  put("docs/acme.md", "Proposal: caf\u00e9 and na\u00efve automation\n");
  put("docs/logo.png", "\0binary");
  save("Add them");
  const run = runStep(UNICODE, dir);
  assert.equal(run.status, 0, run.stdout + run.stderr);
});

test("ci.yml: every scanner it downloads has a fixed version and a checked sha256", () => {
  const text = CI.join("\n");
  const versions = [...text.matchAll(/GL_VER="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(versions)], ["8.30.0"]);
  assert.equal(text.match(/\$\{GL_SHA256\} {2}\S+" \| sha256sum -c -/g)?.length, versions.length);
  assert.match(text, /\$\{OSV_SHA256\} {2}\S+" \| sha256sum -c -/);
  for (const [install] of text.matchAll(/pipx? install (--user )?semgrep\S*/g)) assert.match(install, /==\d+\.\d+\.\d+$/);
});
