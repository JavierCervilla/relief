/**
 * Adversarial pass on RELE-56, round 2 (diff adc40db..dcbc486). The promise of the round (its test
 * and commit): «a rerun that moves the run's start while the pages are read is seen: the old
 * attempt's report is refused». A rerun keeps the run's id and moves `run_started_at`; the report is
 * only an artifact made after the start the listing returned.
 *
 * H9 (A3, partial read; sibling of the CodeRabbit case): the round compares the start only on page
 * 1, the one page that is read twice. Under the same model the round uses (a rerun keeps the run's id,
 * so its place in a newest-first listing), a `relevo-judge` run that sits on page 2 of 3 and is rerun
 * after page 2 is served and before page 3 is never read again: page 1 did not move, the listing is
 * accepted with the old start, and the old attempt's artifact (made after the old start, before the
 * new one) comes back as the report. That is the exact outcome the round fixed for page 1.
 *
 * Triage: ENDURECIMIENTO. It needs more than 200 workflow runs on one commit, a judge run among the
 * older ones, and a rerun landing inside the paging window (one or two requests). The window is the
 * same kind as the one left after any listing returns and before its artifacts are read, which the
 * design accepts, and nothing builds `GithubChecks` into a running desk yet (grep `new GithubChecks`
 * in src/ is empty at dcbc486).
 *
 * Fixed in RELE-58: once its artifact is in hand, the chosen run is read again
 * (`GET /actions/runs/{id}`); an attempt or start that moved since the listing is null. H9 passes
 * and stays as a permanent gate (ratchet).
 */

import { deflateRawSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { GithubApi } from "../../../../src/desk/github/api.js";
import { GithubChecks } from "../../../../src/desk/github/checks.js";

const TOKEN = "ghs_0123456789abcdefghijABCDEFGHIJ";
const SHA = "9b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c3e5b7d";
const API = "https://api.github.com/repos/javiercervilla/relief";
const OLD_START = "2026-12-14T10:00:00Z";
const NEW_START = "2026-12-14T11:00:00Z";
const REPORT = '{"verdict":"old attempt"}';
const PAGE = 100;

function zipOf(name: string, text: string): Buffer {
  const data = Buffer.from(text, "utf8");
  const packed = deflateRawSync(data);
  const fileName = Buffer.from(name, "utf8");
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(packed.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(fileName.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(packed.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(fileName.length, 28);
  const body = Buffer.concat([local, fileName, packed]);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + fileName.length, 12);
  end.writeUInt32LE(body.length, 16);
  return Buffer.concat([body, central, fileName, end]);
}

interface Run { id: number; name: string; head_sha: string; run_started_at: string }

/**
 * A commit with 250 workflow runs, newest first, `relevo-judge` (id 9_000) at `judgeAt`. Its only
 * artifact was made at 10:05, by the attempt started at 10:00. With `rerunWhenPage` set, the judge
 * run is rerun in place (same id, start 11:00) right after that page is served for the first time.
 */
function commit(judgeAt: number, rerunWhenPage: number | null): { checks: GithubChecks; pageReads: number[] } {
  const runs: Run[] = Array.from({ length: 250 }, (_, i) => ({ id: 10_000 - i, name: `ci ${i}`, head_sha: SHA, run_started_at: OLD_START }));
  runs[judgeAt] = { id: 9_000, name: "relevo-judge", head_sha: SHA, run_started_at: OLD_START };
  let pending = rerunWhenPage;
  const pageReads: number[] = [];
  const fetch = (input: string | URL | Request): Promise<Response> => {
    const url = String(input);
    if (url.startsWith(`${API}/actions/runs?`)) {
      const page = Number(new URL(url).searchParams.get("page"));
      pageReads.push(page);
      const body = JSON.stringify({ workflow_runs: runs.slice((page - 1) * PAGE, page * PAGE).map((r) => ({ ...r })) });
      if (pending === page) {
        pending = null;
        runs[judgeAt] = { ...runs[judgeAt]!, run_started_at: NEW_START };
      }
      return Promise.resolve(new Response(body, { status: 200 }));
    }
    // The run itself, as it is now (RELE-58 reads it again once its artifact is in hand).
    if (url === `${API}/actions/runs/9000`) return Promise.resolve(new Response(JSON.stringify(runs[judgeAt]), { status: 200 }));
    if (url.startsWith(`${API}/actions/runs/9000/artifacts`)) {
      const artifacts = [{ id: 7, name: "relevo-judge-report", size_in_bytes: 200, expired: false, created_at: "2026-12-14T10:05:00Z" }];
      return Promise.resolve(new Response(JSON.stringify({ artifacts }), { status: 200 }));
    }
    if (url.startsWith(`${API}/actions/artifacts/7/zip`)) return Promise.resolve(new Response(zipOf("report.json", REPORT)));
    return Promise.resolve(new Response("{}", { status: 599 }));
  };
  return { checks: new GithubChecks(new GithubApi({ token: TOKEN, fetch })), pageReads };
}

describe("A3 · a rerun that moves the judge run's start while later pages are read", () => {
  it("control: nothing rerun, three pages and one re-read of page 1 give the report", async () => {
    const { checks, pageReads } = commit(150, null);
    expect(await checks.judgeReport("javiercervilla/relief", SHA)).toBe(REPORT);
    expect(pageReads).toEqual([1, 2, 3, 1]);
  });

  it("control (the round's fix): the judge run on page 1, rerun after page 1 is served, the old report is refused", async () => {
    const { checks } = commit(50, 1);
    await expect(checks.judgeReport("javiercervilla/relief", SHA)).rejects.toThrow(/rerun/);
  });

  it("H9: the judge run on page 2 of 3, rerun after page 2 is served, the old report is refused", async () => {
    const { checks } = commit(150, 2);
    // Refused by a throw, not a null: the judge records a null report as a terminal FAULT (RELE-58).
    await expect(checks.judgeReport("javiercervilla/relief", SHA)).rejects.toThrow(/rerun/);
  });
});
