#!/usr/bin/env node
// secret-scan.mjs tree|history · RELE-93. Reads with gitleaks the content of every file of HEAD (tree) or of every commit
// HEAD can reach (history), and says where each secret is and nothing else: the log of a public repo is public.
//
// gitleaks decides by the name, the type and the encoding of a file whether to read it, and it reads the history from a
// `git log` that merges, attributes and config can change. So it gets neither: each distinct content goes to a file with
// a neutral name. What it still cannot read is what is compressed or encrypted: images, PDFs, archives.
//
// EXIT: 0 clean · 1 a secret · 2 the scan did not run whole.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PRESET = fileURLToPath(new URL("../presets/gitleaks.toml", import.meta.url));
// gitleaks reads in chunks of 100 kB and can miss a key that a chunk cuts: each piece is smaller and overlaps the next.
const STEP = 64 * 1024;
const OVERLAP = 16 * 1024;
const LINE = 4 * 1024;
// The names that some rule of gitleaks asks for, and the one that the preset lets carry hashes.
const NAMED = /\.(?:php|tf|hcl|ya?ml|p12|pfx)$|nuget\.config$/i;
const CANVAS_LOCK = /(?:^|\/)\.living-canvas\/lock\.json$/;
const NAME_PIECE = /(?=[A-Za-z_-]*\d)(?=[\d_-]*[A-Za-z])[A-Za-z0-9_-]{16,}/g;

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 2 ** 30 });

/** sha → path of every distinct content; with several paths, the first. */
function contents(mode) {
  const paths = new Map();
  const add = (sha, path) => paths.has(sha) || paths.set(sha, path);
  if (mode === "tree") {
    for (const entry of git("ls-tree", "-r", "-z", "HEAD").split("\0")) {
      const [, sha, path] = /^\d+ blob (\S+)\t([^]*)$/.exec(entry) ?? [];
      if (sha) add(sha, path);
    }
    return paths;
  }
  if (git("rev-parse", "--is-shallow-repository").trim() !== "false") throw new Error("the clone is shallow");
  for (const line of git("rev-list", "--objects", "HEAD").split("\n")) {
    const [, sha, path] = /^(\S+) (.+)$/.exec(line) ?? [];
    if (sha) add(sha, path);
  }
  return paths;
}

/** Calls `each(sha, content)` for every blob of `shas`; an object git cannot read is an error. */
async function readBlobs(shas, each) {
  const child = spawn("git", ["cat-file", "--batch"], { stdio: ["pipe", "pipe", "inherit"] });
  child.stdin.on("error", () => {});
  child.stdin.end(shas.map((sha) => `${sha}\n`).join(""));
  let chunks = [];
  let have = 0;
  let need = 0;
  let head = null;
  let done = 0;
  for await (const chunk of child.stdout) {
    chunks.push(chunk);
    have += chunk.length;
    if (have < need) continue;
    let data = Buffer.concat(chunks);
    for (;;) {
      if (!head) {
        const end = data.indexOf(10);
        if (end < 0) break;
        const [sha, type, size] = data.toString("utf8", 0, end).split(" ");
        if (size === undefined) throw new Error(`git cannot read ${sha}`);
        head = { sha, type, size: Number(size) };
        data = data.subarray(end + 1);
      }
      if (data.length <= head.size) break;
      if (head.type === "blob") each(head.sha, data.subarray(0, head.size));
      data = data.subarray(head.size + 1);
      head = null;
      done++;
    }
    chunks = [data];
    have = data.length;
    need = head ? head.size + 1 : 0;
  }
  if (done !== shas.length) throw new Error(`git read ${done} of ${shas.length} objects`);
}

/** The pieces of a content. UTF-16 and UTF-32 are the same letters with NUL bytes between them. */
function* pieces(content) {
  const text = content.includes(0) ? content.filter((byte) => byte !== 0) : content;
  let line = 1;
  let counted = 0;
  for (let at = 0; at === 0 || at + OVERLAP < text.length; at += STEP) {
    // Cut at a line end when one is near: a `gitleaks:allow` stays with its line.
    const before = at === 0 ? -1 : text.lastIndexOf(10, at);
    const start = before >= at - LINE && before >= 0 ? before + 1 : at;
    const after = text.indexOf(10, at + STEP + OVERLAP);
    const end = after >= 0 && after <= at + STEP + OVERLAP + LINE ? after : at + STEP + OVERLAP;
    for (; counted < start; counted++) if (text[counted] === 10) line++;
    yield { line, data: text.subarray(start, end) };
  }
}

function fileName(sha, i, path) {
  if (CANVAS_LOCK.test(path)) return `${sha}.${i}/.living-canvas/lock.json`;
  return `${sha}.${i}${NAMED.exec(path)?.[0] ?? ".txt"}`;
}

/** The commit that brought a content in, for a person to find it. */
function commitOf(sha) {
  const log = ["log", "--format=%H", "--no-show-signature", "--no-color", "--no-patch", "--diff-merges=separate"];
  const run = spawnSync("git", [...log, `--find-object=${sha}`, "HEAD"], { encoding: "utf8" });
  return run.stdout?.trim().split("\n").pop() || "unknown";
}

function report(findings, written, mode) {
  const seen = new Set();
  for (const { RuleID, File, StartLine, Fingerprint } of findings) {
    const { sha, path, line } = written.get(File);
    // The first line of each file is empty, so a finding on its line 2 is on the first one of the piece.
    const at = line + Math.max(StartLine - 2, 0);
    const key = `${RuleID} ${sha} ${at}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // JSON.stringify: a line end in a name does not start a line of the log. A name can hold a key too.
    const name = JSON.stringify(path.replace(NAME_PIECE, "[hidden]"));
    const commit = mode === "history" ? ` · commit ${commitOf(sha)}` : "";
    console.log(`${RuleID} · ${name} line ${at}${commit} · ${Fingerprint}`);
  }
  console.log("A made-up one takes `gitleaks:allow` on its line, or its last field above in .gitleaksignore.");
}

async function main(mode) {
  if (mode !== "tree" && mode !== "history") throw new Error("usage: secret-scan.mjs tree|history");
  const root = git("rev-parse", "--show-toplevel").replace(/\n$/, "");
  const temp = mkdtempSync(join(tmpdir(), "secret-scan-"));
  try {
    const files = join(temp, "files");
    const out = join(temp, "report.json");
    mkdirSync(files);
    const paths = contents(mode);
    const written = new Map();
    let read = 0;
    await readBlobs([...paths.keys()], (sha, content) => {
      read++;
      let i = 0;
      for (const { line, data } of pieces(content)) {
        const name = fileName(sha, i++, paths.get(sha));
        mkdirSync(dirname(join(files, name)), { recursive: true });
        // The empty first line keeps gitleaks from taking the text for a binary by its first bytes.
        writeFileSync(join(files, name), Buffer.concat([Buffer.from("\n"), data]));
        written.set(name, { sha, path: paths.get(sha), line });
      }
    });
    if (written.size === 0) throw new Error("there is nothing to read");
    const run = spawnSync("gitleaks", [
      "dir", ".", "--config", PRESET, "--redact", "--no-banner", "--no-color", "--log-level", "error",
      "--gitleaks-ignore-path", root, "--report-format", "json", "--report-path", out,
    ], { cwd: files, stdio: ["ignore", "ignore", "inherit"] });
    if (run.status !== 0 && run.status !== 1) throw new Error("gitleaks did not run");
    const findings = JSON.parse(readFileSync(out, "utf8"));
    if ((run.status === 1) !== findings.length > 0) throw new Error("gitleaks failed");
    console.log(`${mode}: ${read} distinct contents read, ${findings.length} findings.`);
    if (findings.length) report(findings, written, mode);
    return run.status;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

try {
  process.exitCode = await main(process.argv[2]);
} catch (error) {
  console.log(`secret-scan: ${error.message}`);
  process.exitCode = 2;
}
