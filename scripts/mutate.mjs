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

import { readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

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
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) {
  process.on(signal, () => {
    child?.kill("SIGTERM");
    putBack();
    process.exit(code);
  });
}

/** Exit status of `command args`; a child that cannot start rejects instead of crashing. */
const run = (command, args) =>
  new Promise((resolve, reject) => {
    child = spawn(command, args, { cwd: ROOT, stdio: "ignore" });
    child.on("error", reject);
    child.on("close", (status) => resolve(status));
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
const mutantArgs = (file) => {
  testTexts ??= testTreeTexts(ROOT);
  return ["vitest", "related", ...mutantTargets(file, testTexts), ...MUTANT_VITEST_ARGS];
};

const onlyFlag = process.argv.find((arg) => arg.startsWith("--only="));
const only = onlyFlag ? new Set(onlyFlag.slice("--only=".length).split(",")) : undefined;
const chosen = only ? mutations.filter((m) => only.has(m.id)) : mutations;

const shardFlag = process.argv.find((arg) => arg.startsWith("--shard="));
const shard = shardFlag ? /^--shard=(\d+)\/(\d+)$/.exec(shardFlag) : null;
if (shardFlag && (!shard || Number(shard[1]) < 1 || Number(shard[1]) > Number(shard[2]))) {
  console.error(`--shard espera K/N con 1 <= K <= N, y llegó ${shardFlag}`);
  process.exit(2);
}
const selected = shard
  ? chosen.filter((_, i) => i % Number(shard[2]) === Number(shard[1]) - 1)
  : chosen;

if (selected.length === 0) {
  console.error("ninguna mutación seleccionada");
  process.exit(2);
}

// La suite tiene que estar VERDE antes de empezar. Si no, cada mutación se apunta como "cazada"
// porque la suite sale roja — por el fallo que ya había, no por la mutación. Pasó: M41 se reportó
// cazada con un test en rojo por otro motivo, y sobrevivía. Un verificador que no se verifica a sí
// mismo miente en la dirección cómoda.
if (!process.argv.includes("--no-baseline")) {
  const baseline = spawnSync("npx", VITEST_ARGS, { cwd: ROOT, encoding: "utf8" });
  if (baseline.status !== 0) {
    console.error("la suite ya está ROJA sin mutar: arréglala antes, o cada mutación saldrá 'cazada' por el fallo que ya hay");
    // Which test and why: without it a red baseline in one CI shard (RELE-31's 21/60, RELE-44's
    // 18/60) left nothing to find the cause with.
    const output = `${baseline.stdout ?? ""}${baseline.stderr ?? ""}`;
    // Written synchronously: process.exit drops what a piped stderr has not taken yet.
    writeSync(2, `${output.split("\n").slice(-80).join("\n")}\n`);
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
      status = await run("npx", mutantArgs(mutation.file));
    } catch (error) {
      // `finally` below writes the original back before the exit runs.
      console.error(`vitest could not start: ${error.message}`);
      status = undefined;
    }
    if (status === undefined) {
      writeFileSync(path, original);
      live = undefined;
      process.exit(2);
    }
    if (status === 0) {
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
