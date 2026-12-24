#!/usr/bin/env node
// secret-scan.mjs tree|history · RELE-93. Reads with gitleaks the content of every file of HEAD (tree) or of every commit
// HEAD can reach (history), and says where each secret is and nothing else: the log of a public repo is public.
//
// gitleaks decides by the name, the type and the encoding of a file whether to read it, cuts a folder's files every 100 kB,
// and reads the history from a `git log` that merges, attributes and config can change. So it gets none of that: each
// distinct content goes, whole and under a neutral name, to the only commit of a throwaway repository, and gitleaks reads
// that commit. What it still cannot read is what is compressed or encrypted: images, PDFs, archives.
//
// EXIT: 0 clean · 1 a secret · 2 the scan did not run whole.
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PRESET = fileURLToPath(new URL("../presets/gitleaks.toml", import.meta.url));
// The names that some rule of gitleaks asks for, and the one that the preset lets carry hashes.
const NAMED = /\.(?:php|tf|hcl|ya?ml|p12|pfx)$|nuget\.config$/i;
const CANVAS_LOCK = /(?:^|\/)\.living-canvas\/lock\.json$/;
const NAME_PIECE = /(?=[A-Za-z_-]*\d)(?=[\d_-]*[A-Za-z])[A-Za-z0-9_-]{16,}/g;

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 2 ** 30 });

/** What the rules look at in a path. A content is read once for each kind of path it has: a copy keeps its own rules. */
const kindOf = (path) => (CANVAS_LOCK.test(path) ? "lock" : (NAMED.exec(path)?.[0].toLowerCase() ?? ".txt"));

/** sha → kind → the first path of that kind, and the commit that brought it in. */
function contents(mode) {
  const found = new Map();
  const add = (sha, path, commit) => {
    if (!found.has(sha)) found.set(sha, new Map());
    const kinds = found.get(sha);
    if (!kinds.has(kindOf(path))) kinds.set(kindOf(path), { path, commit });
  };
  if (mode === "tree") {
    for (const entry of git("ls-tree", "-r", "-z", "HEAD").split("\0")) {
      const [, sha, path] = /^\d+ blob (\S+)\t([^]*)$/.exec(entry) ?? [];
      if (sha) add(sha, path);
    }
    return found;
  }
  if (git("rev-parse", "--is-shallow-repository").trim() !== "false") throw new Error("the clone is shallow");
  // Oldest first. Each commit against each of its parents: together they name every path that every content has had.
  const commits = git("rev-list", "--topo-order", "--reverse", "HEAD");
  const raw = execFileSync("git", ["diff-tree", "--stdin", "--root", "-m", "-r", "--raw", "--no-renames", "--no-abbrev", "-z"], {
    input: commits, encoding: "utf8", maxBuffer: 2 ** 30,
  }).split("\0");
  let commit;
  for (let i = 0; i < raw.length; i++) {
    const [, mode, sha] = /^:\d+ (\d+) \S+ (\S+) \w+$/.exec(raw[i]) ?? [];
    if (!mode) {
      commit = raw[i].trim();
      continue;
    }
    const path = raw[++i];
    if (mode !== "000000" && mode !== "160000") add(sha, path, commit); // neither deleted nor a submodule
  }
  return found;
}

const BATCH = 200;

/** Every blob of `shas` as [sha, content]; an object git cannot read is an error. */
function* blobs(shas) {
  for (let from = 0; from < shas.length; from += BATCH) {
    const batch = shas.slice(from, from + BATCH);
    const input = batch.map((sha) => `${sha}\n`).join("");
    const data = execFileSync("git", ["cat-file", "--batch"], { input, maxBuffer: Infinity });
    let at = 0;
    for (const sha of batch) {
      const end = data.indexOf(10, at);
      const [, size] = /^\S+ blob (\d+)$/.exec(data.toString("utf8", at, end)) ?? [];
      if (!size) throw new Error(`git cannot read ${sha}`);
      yield [sha, data.subarray(end + 1, end + 1 + Number(size))];
      at = end + 1 + Number(size) + 1;
    }
  }
}

/**
 * The ways to read a content as text. One with NUL bytes can be UTF-8 with a NUL between two values, UTF-16 or UTF-32, or
 * a mix: it is read as all of them, because a wrong reading finds nothing and a guess can miss the key.
 */
function readings(content) {
  if (!content.includes(0)) return [content];
  const wide = ["utf-16le", "utf-16be"].map((label) => new TextDecoder(label).decode(content));
  return [
    content.map((byte) => byte || 32),
    ...wide.map((text) => Buffer.from(text.replaceAll("\0", " "))),
    ...wide.filter((text) => text.includes("\0")).map((text) => Buffer.from(text.replaceAll("\0", ""))), // UTF-32
  ];
}

const fileName = (sha, i, kind) => (kind === "lock" ? `${sha}.${i}/.living-canvas/lock.json` : `${sha}.${i}${kind}`);

/** The marks of .gitleaksignore: `<content>:<rule>:<line>:<column>`, the last field that this script prints. */
function allowed(root) {
  try {
    return new Set(readFileSync(join(root, ".gitleaksignore"), "utf8").split("\n").map((line) => line.trim()));
  } catch (error) {
    if (error.code === "ENOENT") return new Set();
    throw error;
  }
}

/** The findings that no mark allows, each one once: two readings or two names can show the same one. */
function distinct(findings, written, marks) {
  const found = new Map();
  for (const { RuleID, File, StartLine, StartColumn } of findings) {
    const { sha, path, commit } = written.get(File);
    const mark = `${sha}:${RuleID}:${StartLine}:${StartColumn}`;
    if (!marks.has(mark) && !found.has(mark)) found.set(mark, { RuleID, path, commit, at: StartLine, mark });
  }
  return [...found.values()];
}

function report(findings) {
  for (const { RuleID, path, commit, at, mark } of findings) {
    // JSON.stringify: a line end in a name does not start a line of the log. A name can hold a key too.
    const name = JSON.stringify(path.replace(NAME_PIECE, "[hidden]"));
    console.log(`${RuleID} · ${name} line ${at}${commit ? ` · commit ${commit}` : ""} · ${mark}`);
  }
  if (findings.length === 0) return;
  console.log("A made-up one takes `gitleaks:allow` on its line. If no file has it any more, its last field above goes to");
  console.log(".gitleaksignore instead.");
}

/** Writes every content to `dir` in all its readings and kinds: file name → where it comes from. */
function writeAll(found, dir) {
  const written = new Map();
  for (const [sha, content] of blobs([...found.keys()])) {
    let i = 0;
    for (const text of readings(content)) {
      for (const [kind, from] of found.get(sha)) {
        const name = fileName(sha, i++, kind);
        mkdirSync(dirname(join(dir, name)), { recursive: true });
        writeFileSync(join(dir, name), text);
        written.set(name, { sha, ...from });
      }
    }
  }
  return written;
}

// The last file of the commit. gitleaks says «no leaks found» when git fails under it, so a run that does not find this
// made-up token has not read everything.
const CANARY = "~canary.txt";

/** What gitleaks finds in the files of `dir`. */
function gitleaks(dir, out) {
  writeFileSync(join(dir, CANARY), `t = ghp_${randomBytes(18).toString("hex")}\n`);
  // No git config of the machine, nor of a caller such as a hook.
  const clean = Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"));
  const env = { ...Object.fromEntries(clean), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const run = (command, args) => spawnSync(command, args, { cwd: dir, env, stdio: ["ignore", "ignore", "inherit"] }).status;
  const who = ["-c", "user.name=scan", "-c", "user.email=scan@example.com"];
  for (const args of [["init", "-q"], ["add", "-A", "-f"], [...who, "commit", "-q", "-m", "scan"]]) {
    if (run("git", args) !== 0) throw new Error(`git ${args.at(-1)} failed`);
  }
  const status = run("gitleaks", [
    "git", ".", "--config", PRESET, "--redact", "--no-banner", "--no-color", "--log-level", "error",
    "--log-opts=--root --text --no-renames HEAD", "--report-format", "json", "--report-path", out,
  ]);
  if (status !== 1) throw new Error("gitleaks did not run");
  const findings = JSON.parse(readFileSync(out, "utf8"));
  if (!findings.some(({ File }) => File === CANARY)) throw new Error("gitleaks did not read everything");
  return findings.filter(({ File }) => File !== CANARY);
}

function main(mode) {
  if (mode !== "tree" && mode !== "history") throw new Error("usage: secret-scan.mjs tree|history");
  const root = git("rev-parse", "--show-toplevel").replace(/\n$/, "");
  const temp = mkdtempSync(join(tmpdir(), "secret-scan-"));
  try {
    const files = join(temp, "files");
    mkdirSync(files);
    const found = contents(mode);
    if (found.size === 0) throw new Error("there is nothing to read");
    const written = writeAll(found, files);
    const findings = distinct(gitleaks(files, join(temp, "report.json")), written, allowed(root));
    console.log(`${mode}: ${found.size} distinct contents read, ${findings.length} findings.`);
    report(findings);
    return findings.length ? 1 : 0;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

try {
  process.exitCode = main(process.argv[2]);
} catch (error) {
  console.log(`secret-scan: ${error.message}`);
  process.exitCode = 2;
}
