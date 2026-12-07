/**
 * Adversarial pass, RELE-33 (qa-adversario, round 2, first pass of this role): the promise attacked is
 * «the README never claims what the code does not do» and «the drift test catches a route or tool that
 * is served but undocumented, or documented but nonexistent». A plain `it` that is red is a blocker;
 * `it.fails` is an open hardening finding (its body asserts the promise, so it goes red when fixed);
 * a `probe` is something the code held.
 *
 * The drift cases run the repo's own `tests/docs/readme.drift.test.ts`, unmodified, on a temporary copy
 * of the repo where only the README (and, for one case, `src/http/routes.ts`) is mutated.
 */

import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Judgement, SubmitResult } from "../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../src/desk/store/sqlite-store.js";
import { resolveConfig } from "../../src/http/config.js";
import { PR_URL } from "../desk/judge/scenarios.js";
import { Harness, leaseId, next, unitFixture } from "../desk/store/helpers.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const README = readFileSync(join(ROOT, "README.md"), "utf8");

interface Mutant {
  readme?: (text: string) => string;
  routes?: (text: string) => string;
}

/** Exit status of the repo's drift test on a copy of the repo with `mutant` applied. */
function driftOn(mutant: Mutant): number {
  const dir = mkdtempSync(join(tmpdir(), "readme-adv-"));
  try {
    cpSync(join(ROOT, "src"), join(dir, "src"), { recursive: true });
    cpSync(join(ROOT, "tests/docs/readme.drift.test.ts"), join(dir, "tests/docs/readme.drift.test.ts"));
    for (const file of ["package.json", "vitest.config.ts", "JOIN.md"]) cpSync(join(ROOT, file), join(dir, file));
    symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));
    writeFileSync(join(dir, "README.md"), (mutant.readme ?? ((t) => t))(README));
    const routesPath = join(dir, "src/http/routes.ts");
    const routes = readFileSync(routesPath, "utf8");
    const mutated = (mutant.routes ?? ((t) => t))(routes);
    if (mutant.routes !== undefined && mutated === routes) throw new Error("the routes mutant did not apply");
    writeFileSync(routesPath, mutated);
    const vitest = join(ROOT, "node_modules/vitest/vitest.mjs");
    const run = spawnSync(process.execPath, [vitest, "run", "tests/docs/readme.drift.test.ts"], {
      cwd: dir,
      encoding: "utf8",
      timeout: 60_000,
    });
    return run.status ?? -1;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Inserts `line` right before the README's «La valla con nonce» bullet, in «Qué funciona hoy». */
const inWorking = (line: string) => (text: string): string => {
  const at = "- **La valla con nonce**";
  if (!text.includes(at)) throw new Error("anchor gone");
  return text.replace(at, `${line}\n${at}`);
};

describe("probe · the copy harness", () => {
  it("probe: the unmutated copy passes the drift test, and a mutant it is built to catch goes red", () => {
    expect(driftOn({})).toBe(0);
    expect(driftOn({ readme: inWorking("- `GET /desk/v1/disputes` lista las disputas.") })).not.toBe(0);
  }, 60_000);
});

// ---------------------------------------------------------------------------------------------------
// F1 · BLOCKER · A12 (the promise the docs make) · README «Envíos: tres por lease como mucho».
// The store refuses a submission only when 3 of the lease's submissions are not FAULT
// (src/desk/store/submit-ops.ts:108): a lease takes a 4th submission after one FAULT. JOIN.md says
// «at most 3 submissions … and a FAULT does not count»; the README drops the qualifier, so its number
// is false for a reader of the README alone (an operator, a client with a read token).
// ---------------------------------------------------------------------------------------------------

const sha = (n: number): string => String(n).repeat(40).slice(0, 40);
const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
const PASSED: Judgement = {
  verdict: null,
  reason: null,
  steps: [...EARLY, ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }))],
};
const FAULT: Judgement = {
  verdict: "FAULT",
  reason: "job_cancelled",
  steps: [...EARLY, { step: "J4", status: "fail", detail: "x" }, { step: "J5", status: "skipped" }, { step: "J6", status: "skipped" }],
};

describe("F1 · A12 · the README's «tres [envíos] por lease como mucho»", () => {
  let h: Harness;
  let store: SqliteDeskStore;
  beforeEach(() => {
    h = new Harness();
    store = h.open();
  });
  afterEach(() => h.dispose());

  let keys = 0;
  function submit(lease: string, n: number): SubmitResult {
    keys += 1;
    return store.submit({ handle: "alice", idempotencyKey: `readme-adv-${keys}`, request: { lease_id: lease, pr_url: PR_URL, head_sha: sha(n) } });
  }

  it("a lease takes at most the number of submissions the README states", () => {
    const sentence = README.split(/(?<=[.;])\s/).find((s) => s.includes("por lease como mucho"));
    expect(sentence, "the README no longer states a per-lease cap").toBeDefined();
    // The README's cap: 3, unless the sentence itself says a FAULT does not count.
    const cap = /tres/.test(sentence ?? "") && !/FAULT/.test(sentence ?? "") ? 3 : Number.POSITIVE_INFINITY;

    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    const stored: string[] = [];
    for (const n of [1, 2, 3, 4]) {
      const result = submit(lease, n);
      if ("error" in result) break;
      stored.push(result.submission.id);
      store.recordJudgement(result.submission.id, PASSED);
      // The first one is a FAULT (CI cancelled: not the agent's); the rest are still judging.
      if (n === 1) store.recordVerdict(result.submission.id, FAULT);
    }
    expect({ storedOnOneLease: stored.length, readmeCap: cap }).toEqual({
      storedOnOneLease: Math.min(stored.length, cap),
      readmeCap: cap,
    });
  });
});

// ---------------------------------------------------------------------------------------------------
// F2 · HARDENING · A12 · the drift test does not see a nonexistent route named in prose outside
// «Qué no hay todavía» unless it is written exactly «METHOD /desk/…»: the contract's own name for the
// planned route, `POST /units` (README:105), or a path without its method, passes green.
// ---------------------------------------------------------------------------------------------------

describe("F2 · A12 · nonexistent routes the drift test cannot see", () => {
  it.fails("the drift test goes red when «Qué funciona hoy» claims `POST /units` works", () => {
    expect(driftOn({ readme: inWorking("- **Proponer unidades**: `POST /units` crea una unidad `proposed`.") })).not.toBe(0);
  }, 60_000);

  it.fails("the drift test goes red when «Qué funciona hoy» names a nonexistent desk path without its method", () => {
    expect(driftOn({ readme: inWorking("- **Disputas**: una persona las resuelve en `/desk/v1/disputes` (GET).") })).not.toBe(0);
  }, 60_000);
});

// ---------------------------------------------------------------------------------------------------
// F3 · HARDENING · A12 · what «Qué no hay todavía» names is never checked to be absent, and a table row
// anywhere counts as documented. Found when RELE-30 was planned: a route that lands with its row while
// a bullet of «Qué no hay todavía» still says it does not exist keeps the test green, and the README
// then says a served route does not exist. RELE-30 removed its own bullet by hand; the probe now plants
// a route of its own (`GET /desk/v1/disputes`) with both the row and the stale bullet.
// ---------------------------------------------------------------------------------------------------

describe("F3 · A12 · a served route the README still lists as not there yet", () => {
  it.fails("the drift test goes red when a route lands but «Qué no hay todavía» still says it does not exist", () => {
    const routes = (text: string): string =>
      text.replace(
        '  ["GET /desk/v1/join", {',
        '  ["GET /desk/v1/disputes", { scopes: ["human"], body: null, agentHeaders: false, run: joinHandler }],\n  ["GET /desk/v1/join", {',
      );
    const row = "| `GET /desk/v1/disputes` | human | Las disputas. |";
    const stale = "- **Disputas**: `GET /desk/v1/disputes` no existe todavía.";
    const readme = (text: string): string => {
      const at = "| `POST /desk/v1/adversarial/repros` |";
      const line = text.split("\n").find((l) => l.startsWith(at));
      if (line === undefined || !text.includes("## Qué no hay todavía\n")) throw new Error("anchor gone");
      return text.replace(line, `${line}\n${row}`).replace("## Qué no hay todavía\n", `## Qué no hay todavía\n\n${stale}\n`);
    };
    expect(driftOn({ routes, readme })).not.toBe(0);
  }, 60_000);
});

// ---------------------------------------------------------------------------------------------------
// F4 · HARDENING · A1 (boundary input) · README:177 «RELEVO_HOST, la interfaz (por defecto 127.0.0.1 …)».
// An empty RELEVO_HOST (what `docker compose` interpolates for an unset variable) was kept as "" by
// `resolveConfig` and Node listened on every interface: the plain-HTTP desk, bearer tokens included,
// left the machine. Fixed in RELE-34: a blank variable is an unset one (`setting`, src/http/config.ts).
// ---------------------------------------------------------------------------------------------------

describe("F4 · A1 · an empty RELEVO_HOST", () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((done) => (server === undefined ? done() : server.close(() => done()))));

  it("an empty RELEVO_HOST is refused or falls back to loopback, never every interface", async () => {
    const resolved = resolveConfig({ RELEVO_DB: "desk.db", RELEVO_HOST: "", RELEVO_PORT: "0" }, "JOIN.md");
    if (!resolved.ok) return;
    const s = createServer();
    server = s;
    await new Promise<void>((done) => s.listen(resolved.config.port, resolved.config.host, () => done()));
    const address = s.address();
    expect(typeof address === "object" && address !== null ? address.address : "?").toMatch(/^(127\.0\.0\.1|::1)$/);
  });
});
