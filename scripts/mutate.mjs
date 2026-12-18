#!/usr/bin/env node
/**
 * Batería de mutaciones: rompe la implementación a propósito y comprueba que los tests lo cazan.
 *
 * Existe porque una batería en verde no dice nada por sí sola. Un aserto que nunca se ha visto fallar
 * puede estar comprobando el aire, y el caso ya medido en este equipo es un test que pasaba con y sin el
 * parche. Cada mutación de `mutations.json` desactiva UN invariante; si los tests siguen verdes, ese
 * invariante no está protegido por nadie y el fallo es del test, no del código.
 *
 * Uso:  node scripts/mutate.mjs [--only M3,M7] [--shard=K/N] [--no-baseline] [--self-test]
 *
 * `--shard=K/N` corre solo las mutaciones cuyo índice i cumple `i % N === K - 1`. Existe porque la batería
 * entera llegó a 14 de los 15 minutos del job de CI (RELE-7): el CI la reparte en N jobs paralelos, y entre
 * los N cubren cada mutación exactamente una vez. Con `--only`, el reparto se hace sobre las elegidas.
 * Sale con código 1 si alguna mutación sobrevive, y con 2 si la suite ya estaba roja sin mutar.
 *
 * `--no-baseline` skips the unmutated run. Only for a caller that gates on a run of the whole suite
 * on the same commit: CI's shards, whose aggregate check needs the `gate` job (RELE-61). Sixty
 * baselines a PR were sixty chances for a load flake to turn the verdict red (RELE-23 H1).
 *
 * `--self-test` comprueba que la guarda del baseline SABE ponerse roja. Existe porque esa guarda es el
 * arreglo de «el verificador contaba suite-en-rojo como mutación-cazada», y sin un test se puede borrar
 * sin que nada se entere — o sea, es exactamente la clase de fallo que ella misma arregla. El
 * precedente es `gate-lint --self-test`, en este mismo repo.
 */

import { existsSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { changedSelection } from "./mutant-select.mjs";
import { mutantTargets, testTreeTexts } from "./mutant-targets.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const mutations = JSON.parse(readFileSync(join(ROOT, "scripts/mutations.json"), "utf8"));

/**
 * Every `from` must occur exactly once in its file (RELE-38 round 3). Missing, the mutation tests
 * nothing; twice or more, `replace` mutates the first and the reader cannot tell which one is meant,
 * and a refactor that copies the line silently moves the mutation. One check, for the run and for
 * `--self-test`, which runs it over the whole battery so CI fails before any shard does.
 */
function patternProblems(list, read) {
  const problems = [];
  for (const mutation of list) {
    let text;
    try {
      text = read(mutation.file);
    } catch {
      problems.push(`${mutation.id}: ${mutation.file} does not exist`);
      continue;
    }
    const count = mutation.from === "" ? 0 : text.split(mutation.from).length - 1;
    if (count !== 1) problems.push(`${mutation.id}: its "from" occurs ${count} times in ${mutation.file}, not exactly once`);
  }
  return problems;
}

const readRepoFile = (file) => readFileSync(join(ROOT, file), "utf8");

// What an interrupted run must put back: the file under mutation, and the self-test's broken
// fixture. spawnSync blocks the signal handlers, so a child that runs while one of them is in the
// tree goes through `run` (RELE-65: an interrupted battery left a live mutant in the tree, and
// Ctrl-C in --self-test left the fixture).
let live;
let fixtureLeft;
let child;
const putBack = () => {
  if (live !== undefined) writeFileSync(live.path, live.original);
  if (fixtureLeft !== undefined) rmSync(fixtureLeft, { force: true });
};
// The exit waits for the child to close (RELE-62, CodeRabbit on #47): a nested battery that
// outlived its parent could still write a mutant into a checkout that looked restored.
const alive = () => child !== undefined && child.exitCode === null && child.signalCode === null;
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) {
  process.on(signal, () => {
    putBack();
    if (!alive()) process.exit(code);
    child.once("close", () => {
      putBack();
      process.exit(code);
    });
    killTree(child, "SIGTERM");
  });
}

// Each child leads its own process group, so a stop reaches vitest's workers and whatever a test
// spawned: a grandchild holding a pipe kept a cancelled vitest from ever exiting (RELE-62).
function killTree(proc, signal) {
  try {
    process.kill(-proc.pid, signal);
  } catch {
    proc.kill(signal);
  }
}

/**
 * Exit status and output of `command args`; a child that cannot start rejects instead of crashing.
 * Past `timeoutMs` the whole group is killed and the status is null with `timedOut` set.
 */
const run = (command, args, capture = false, timeoutMs = 0) =>
  new Promise((resolve, reject) => {
    child = spawn(command, args, { cwd: ROOT, detached: true, stdio: capture ? ["ignore", "pipe", "pipe"] : "ignore" });
    let output = "";
    let timedOut = false;
    const proc = child;
    const timer = timeoutMs > 0 ? setTimeout(() => ((timedOut = true), killTree(proc, "SIGKILL")), timeoutMs) : undefined;
    proc.stdout?.on("data", (chunk) => (output += chunk));
    proc.stderr?.on("data", (chunk) => (output += chunk));
    proc.on("error", (error) => (clearTimeout(timer), reject(error)));
    proc.on("close", (status) => {
      clearTimeout(timer);
      resolve(capture ? { status: timedOut ? null : status, output, timedOut } : status);
    });
  });

if (process.argv.includes("--self-test")) {
  // The pattern check must be able to go red: a missing and a duplicated pattern, each named.
  const files = { "a.ts": "one two one" };
  const probe = patternProblems(
    [
      { id: "MISSING", file: "a.ts", from: "three" },
      { id: "TWICE", file: "a.ts", from: "one" },
      { id: "ONCE", file: "a.ts", from: "two" },
      { id: "NOFILE", file: "b.ts", from: "one" },
    ],
    (file) => {
      if (!(file in files)) throw new Error("ENOENT");
      return files[file];
    },
  );
  const named = probe.map((p) => p.split(":")[0]).join(",");
  if (named !== "MISSING,TWICE,NOFILE") {
    console.error(`self-test: the pattern check should name MISSING,TWICE,NOFILE and named "${named}"`);
    process.exit(1);
  }
  const problems = patternProblems(mutations, readRepoFile);
  if (problems.length > 0) {
    console.error(`self-test: ${problems.length} mutations without exactly one pattern:\n  ${problems.join("\n  ")}`);
    process.exit(1);
  }
  console.log(`self-test: every one of the ${mutations.length} patterns occurs exactly once in its file.`);
  // Rompe un test a propósito en una copia del árbol y exige que el baseline lo cace con exit 2.
  const fixture = join(ROOT, "tests/__self-test-roto.test.ts");
  fixtureLeft = fixture;
  writeFileSync(
    fixture,
    'import { expect, it } from "vitest";\nit("roto a propósito", () => { expect(1).toBe(2); });\n',
  );
  // La limpieza va ANTES de cada `process.exit`, nunca en un `finally`: `process.exit` no ejecuta los
  // `finally`, así que el fixture roto se quedaba en el árbol y dejaba la suite en rojo. Lo encontró el
  // propio gate al correr `npm run mutate` justo después.
  const status = await run("node", [join(ROOT, "scripts/mutate.mjs"), "--only=M10"]).catch(() => null);
  rmSync(fixture, { force: true });
  fixtureLeft = undefined;
  if (status !== 2) {
    console.error(`self-test: con la suite rota esperaba exit 2 y salió ${status}`);
    process.exit(1);
  }
  console.log("self-test: con la suite rota, la batería se niega a correr (exit 2). Correcto.");
  process.exit(0);
}

// tests/integration/ spawns the real vitest (about a second each run) to pin the test_id
// contract (RELE-7). Running it under every mutant would add that second 180+ times to a CI job
// with a 15-minute limit, and no mutant in mutations.json needs it to go red: each rule has a
// fast unit test. `npm test`, in the CI gate job, still runs it on every push.
const VITEST_ARGS = ["vitest", "run", "--silent", "--exclude", "tests/integration/**"];

// Under a mutant, A12 goes red for every mutation (applying one removes its own `from`), so the
// battery counted every mutant as caught without any behavioral test (RELE-65, CodeRabbit on
// #45). The baseline and `npm test` still run it; only the runs with a mutant leave it out.
// A3 tests the battery itself in a sandbox, and no mutant touches mutate.mjs: under each mutant it
// would only add seconds to every shard. tests/integration/mutate-battery.test.ts fails if a test
// outside tests/integration reads mutations.json and is not listed here.
const MUTANT_RUN_EXCLUDES = [
  "tests/e2e/journeys/adversarial/A12-battery-anchors-on-head.test.ts",
  "tests/e2e/journeys/adversarial/A3-mutate-interrupted-leaves-tree-dirty.test.ts",
];
// A mutant runs only the tests related to its file (RELE-62; see mutant-targets.mjs), and stops at
// its first red test (--bail=1). Both can only turn a caught mutant into a survivor, never the
// reverse; --passWithNoTests makes a mutant with no selected test survive instead of exiting 1.
const MUTANT_VITEST_ARGS = [
  "--run", "--silent", "--passWithNoTests", "--bail=1", "--exclude", "tests/integration/**",
  ...MUTANT_RUN_EXCLUDES.flatMap((file) => ["--exclude", file]),
];
let testTexts;
const mutantArgs = (file, bail = true) => {
  testTexts ??= testTreeTexts(ROOT);
  const flags = bail ? MUTANT_VITEST_ARGS : MUTANT_VITEST_ARGS.filter((flag) => flag !== "--bail=1");
  return ["vitest", "related", ...mutantTargets(file, testTexts), ...flags];
};
// A mutant run past this is killed: CI shards hung on one for their whole 15 minutes (RELE-62).
const MUTANT_TIMEOUT_MS = Number(process.env.MUTANT_TIMEOUT_MS ?? 180_000);

/**
 * Status of a mutant run: 0 survives, non-zero caught, "timeout" when it never ended. A hang
 * proves nothing about the mutant, so it is retried once without --bail, then reported.
 */
async function mutantStatus(file) {
  for (const bail of [true, false]) {
    const result = await run("npx", mutantArgs(file, bail), true, MUTANT_TIMEOUT_MS);
    if (!result.timedOut) return result.status;
    console.log(`  … killed after ${MUTANT_TIMEOUT_MS} ms${bail ? ", retrying without --bail" : ""}:`);
    console.log(result.output.split("\n").slice(-30).join("\n"));
  }
  return "timeout";
}

const onlyFlag = process.argv.find((arg) => arg.startsWith("--only="));
const only = onlyFlag ? new Set(onlyFlag.slice("--only=".length).split(",")) : undefined;
const changedFlag = process.argv.find((arg) => arg.startsWith("--changed="));
const byDiff = changedFlag ? diffSelection(changedFlag.slice("--changed=".length)) : undefined;
const chosen = mutations.filter((m) => (!only || only.has(m.id)) && (!byDiff || byDiff.has(m.id)));

/**
 * The ids `--changed=<ref>` selects (RELE-62; see mutant-select.mjs). Git failing is exit 2:
 * reading no diff must never look like a diff that reaches no mutation.
 */
function diffSelection(ref) {
  const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  let changed;
  let baseList;
  let base;
  let baseFiles;
  try {
    base = git("merge-base", ref, "HEAD").trim();
    // -z: a path with non-ASCII bytes would come quoted and match no file (RELE-67).
    changed = git("diff", "-z", "--name-only", "--no-renames", base, "HEAD").split("\0").filter(Boolean);
    baseList = changed.includes("scripts/mutations.json") ? git("show", `${base}:scripts/mutations.json`) : "[]";
    baseFiles = new Set(git("ls-tree", "-r", "-z", "--name-only", base).split("\0").filter(Boolean));
  } catch (error) {
    console.error(`--changed: cannot read the diff against ${ref}: ${error.message}`);
    process.exit(2);
  }
  const cached = (load) => {
    const memo = new Map();
    return (file) => {
      if (!memo.has(file)) memo.set(file, load(file));
      return memo.get(file);
    };
  };
  const read = cached((file) => (existsSync(join(ROOT, file)) ? readFileSync(join(ROOT, file), "utf8") : undefined));
  // The base side of a changed test (Guardián round 1 on #48). A file the base tree lists but git
  // cannot show is exit 2, like any other unreadable diff: never a smaller selection.
  const baseRead = cached((file) => {
    if (!baseFiles.has(file)) return undefined;
    try {
      return git("show", `${base}:${file}`);
    } catch (error) {
      console.error(`--changed: cannot read ${file} on ${base}: ${error.message}`);
      process.exit(2);
    }
  });
  let baseMutations = [];
  try {
    baseMutations = JSON.parse(baseList);
  } catch {
    // An unreadable old list: every entry counts as changed, which over-selects.
  }
  const pick = changedSelection({ mutations, baseMutations, changed, texts: testTreeTexts(ROOT), read, baseRead });
  console.log(pick.all ? `--changed ${ref}: the diff touches what every run depends on; whole battery` : `--changed ${ref}: ${pick.ids.length} mutations reach the diff`);
  if (pick.removed.length > 0) console.log(`--changed ${ref}: the PR removes ${pick.removed.join(", ")} from mutations.json; nothing runs them now, review why`);
  return pick.all ? undefined : new Set(pick.ids);
}

const shardFlag = process.argv.find((arg) => arg.startsWith("--shard="));
const shard = shardFlag ? /^--shard=(\d+)\/(\d+)$/.exec(shardFlag) : null;
if (shardFlag && (!shard || Number(shard[1]) < 1 || Number(shard[1]) > Number(shard[2]))) {
  console.error(`--shard espera K/N con 1 <= K <= N, y llegó ${shardFlag}`);
  process.exit(2);
}
const selected = shard
  ? chosen.filter((_, i) => i % Number(shard[2]) === Number(shard[1]) - 1)
  : chosen;

if (selected.length === 0 && byDiff !== undefined) {
  // The night runs the whole battery on main; on a PR nothing here can be caught or survive.
  console.log("no mutation in this shard reaches the diff: nothing to run");
  process.exit(0);
}
if (selected.length === 0) {
  console.error("ninguna mutación seleccionada");
  process.exit(2);
}

// La suite tiene que estar VERDE antes de empezar. Si no, cada mutación se apunta como "cazada"
// porque la suite sale roja — por el fallo que ya había, no por la mutación. Pasó: M41 se reportó
// cazada con un test en rojo por otro motivo, y sobrevivía. Un verificador que no se verifica a sí
// mismo miente en la dirección cómoda.
if (!process.argv.includes("--no-baseline")) {
  // Async, like the mutant runs, so a signal during the baseline is handled at once.
  const baseline = await run("npx", VITEST_ARGS, true).catch((error) => ({ status: null, output: error.message }));
  if (baseline.status !== 0) {
    console.error("la suite ya está ROJA sin mutar: arréglala antes, o cada mutación saldrá 'cazada' por el fallo que ya hay");
    // Which test and why: without it a red baseline in one CI shard (RELE-31's 21/60, RELE-44's
    // 18/60) left nothing to find the cause with.
    // Written synchronously: process.exit drops what a piped stderr has not taken yet.
    writeSync(2, `${baseline.output.split("\n").slice(-80).join("\n")}\n`);
    process.exit(2);
  }
}

const survivors = [];

for (const mutation of selected) {
  const path = join(ROOT, mutation.file);
  const original = readFileSync(path, "utf8");

  const [problem] = patternProblems([mutation], () => original);
  if (problem !== undefined) {
    // Una mutación que ya no se puede aplicar es una mutación que miente sobre lo que cubre.
    console.log(`✗ ${problem} — actualiza mutations.json`);
    survivors.push(mutation.id);
    continue;
  }

  live = { path, original };
  writeFileSync(path, original.replace(mutation.from, mutation.to));
  try {
    let status;
    try {
      status = await mutantStatus(mutation.file);
    } catch (error) {
      // Restored just below, not by `finally`: process.exit does not run `finally` blocks.
      console.error(`vitest could not start: ${error.message}`);
      status = undefined;
    }
    if (status === undefined) {
      writeFileSync(path, original);
      live = undefined;
      process.exit(2);
    }
    if (status === "timeout") {
      console.log(`✗ ${mutation.id}  TIMEOUT — its run never ended, so nothing showed it caught — ${mutation.what}`);
      survivors.push(mutation.id);
    } else if (status === 0) {
      console.log(`✗ ${mutation.id}  SOBREVIVE — ${mutation.what}`);
      survivors.push(mutation.id);
    } else {
      console.log(`✓ ${mutation.id}  cazada — ${mutation.what}`);
    }
  } finally {
    writeFileSync(path, original);
    live = undefined;
  }
}

console.log(
  survivors.length === 0
    ? `\n${selected.length} mutaciones, todas cazadas.`
    : `\n${survivors.length} de ${selected.length} sobreviven: ${survivors.join(", ")}`,
);
process.exit(survivors.length === 0 ? 0 : 1);
