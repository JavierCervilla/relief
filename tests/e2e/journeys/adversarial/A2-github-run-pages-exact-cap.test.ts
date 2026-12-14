/**
 * Adversarial pass on RELE-22, round 4 (full pass on cb0f5cd). The promise (CHANGELOG): «los runs de
 * workflow del commit también se leen por páginas (de 100, hasta 10) [...]; pasado el tope, lanza un
 * error».
 *
 * H7 (A2, boundary), a sibling of round 2's H3 on the other paged loop: a commit with exactly 1 000
 * workflow runs has exactly 10 pages, within the cap, but the loop stops only on a short page, so after
 * a full page 10 `judgeReport` throws «more than 10 pages» and the `relevo-judge` run on page 3 is
 * never read.
 *
 * Triage: ENDURECIMIENTO. Exactly 1 000 runs on one commit is a count one has to aim for, the failure
 * is closed (a throw: the judge asks again, then FAULT at its deadline), and the class is H3's, already
 * in fix-forward: one fix for both loops.
 *
 * Fixed in RELE-56 with H3: H7 passes and stays as a permanent gate (ratchet). The fake now gives the
 * run its `run_started_at` and the artifact its `created_at` (the report is bound to the run's latest
 * attempt) and redirects to GitHub's artifact storage (no other host is followed); against the code
 * before the fix H7 still fails, at the page cap.
 */

import { describe, expect, it } from "vitest";

import { GithubApi } from "../../../../src/desk/github/api.js";
import { GithubChecks, MAX_RUN_PAGES } from "../../../../src/desk/github/checks.js";

const TOKEN = "ghs_0123456789abcdefghijABCDEFGHIJ";
const SHA = "9b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c3e5b7d";
const PAGE = 100;
const REPORT = '{"schema":"relevo.judge-report/v1"}';

/** A zip holding one stored `report.json`. */
function zipOf(text: string): Buffer {
  const data = Buffer.from(text, "utf8");
  const name = Buffer.from("report.json", "utf8");
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28);
  const body = Buffer.concat([local, name, data]);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(body.length, 16);
  return Buffer.concat([body, central, name, end]);
}

/** GitHub with `total` workflow runs on the commit, 100 a page, `relevo-judge` (id 7000) on page 3. */
function github(total: number): GithubChecks {
  const runs = Array.from({ length: total }, (_, i) => ({
    id: i === 250 ? 7000 : 10_000 + total - i,
    name: i === 250 ? "relevo-judge" : `workflow-${i}`,
    head_sha: SHA,
    run_started_at: "2026-12-14T10:00:00Z",
  }));
  const fetch = (input: string | URL | Request): Promise<Response> => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/actions/runs")) {
      const page = Number(url.searchParams.get("page") ?? "1");
      const body = { total_count: total, workflow_runs: runs.slice((page - 1) * PAGE, page * PAGE) };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    }
    // The run read again once its artifact is in hand (RELE-58): not rerun.
    if (url.pathname.endsWith("/actions/runs/7000")) return Promise.resolve(new Response(JSON.stringify(runs[250]), { status: 200 }));
    if (url.pathname.endsWith("/actions/runs/7000/artifacts")) {
      const artifacts = [{ id: 55, name: "relevo-judge-report", size_in_bytes: 200, expired: false, created_at: "2026-12-14T10:05:00Z" }];
      return Promise.resolve(new Response(JSON.stringify({ artifacts }), { status: 200 }));
    }
    if (url.pathname.endsWith("/actions/artifacts/55/zip")) {
      return Promise.resolve(new Response(null, { status: 302, headers: { location: "https://productionresultssa0.blob.core.windows.net/z" } }));
    }
    if (url.hostname === "productionresultssa0.blob.core.windows.net") return Promise.resolve(new Response(zipOf(REPORT)));
    return Promise.resolve(new Response("{}", { status: 404 }));
  };
  return new GithubChecks(new GithubApi({ token: TOKEN, fetch }));
}

describe("A2 · the workflow-run page cap at its exact edge", () => {
  it("control: 999 runs (10 pages, the last one short) are read", async () => {
    expect(await github(MAX_RUN_PAGES * PAGE - 1).judgeReport("javiercervilla/relief", SHA)).toBe(REPORT);
  });

  it("H7: exactly 1 000 runs are 10 pages, within the cap, and the report is read", async () => {
    expect(await github(MAX_RUN_PAGES * PAGE).judgeReport("javiercervilla/relief", SHA)).toBe(REPORT);
  });
});
