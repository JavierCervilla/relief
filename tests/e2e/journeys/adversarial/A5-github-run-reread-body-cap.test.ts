/**
 * Adversarial pass on RELE-58 (round 1, d10a737). The promise (CHANGELOG, RELE-58): «Una página de runs
 * de workflow tiene su propio tope de 32 MiB (no los 8 MiB de las demás respuestas): cada run trae el
 * mensaje entero del commit», and «El run elegido se vuelve a leer (`GET /actions/runs/{id}`) con su
 * artefacto ya descargado»: a run that was not rerun gives its report.
 *
 * H10 (A5, N-large body; sibling of H8): the re-read of the chosen run returns the same run object the
 * listing carried, `head_commit.message` included, but it is read under `MAX_JSON_BYTES` (8 MiB), not
 * under the 32 MiB the listing was given for exactly that message. A commit whose message is between
 * 8 and 32 MiB lists fine, its artifact is found and downloaded, and then the re-read throws «the
 * answer is too large»: the report is never read, for good, though nothing was rerun.
 *
 * Triage: ENDURECIMIENTO. A commit message over 8 MiB has to be made on purpose; the failure is closed
 * (a throw, never a wrong report). It is the H8 class (one object, two caps) repeated in the read
 * RELE-58 added. It was an expected failure (`it.fails`) until the re-read took the listing's
 * budget (RELE-58, round 2); now it is a plain gate.
 */

import { deflateRawSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { GithubApi, MAX_JSON_BYTES } from "../../../../src/desk/github/api.js";
import { GithubChecks, MAX_RUN_PAGE_BYTES } from "../../../../src/desk/github/checks.js";

const TOKEN = "ghs_0123456789abcdefghijABCDEFGHIJ";
const SHA = "9b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c3e5b7d";
const API = "https://api.github.com/repos/javiercervilla/relief";
const STARTED = "2026-12-14T10:00:00Z";
const REPORT = '{"verdict":"red"}';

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

/** A commit with one run, `relevo-judge`, never rerun, whose commit message weighs `messageBytes`. */
function commitWithMessage(messageBytes: number): { checks: GithubChecks; reread: () => boolean } {
  const head_commit = { id: SHA, message: "m".repeat(messageBytes) };
  const run = { id: 100, name: "relevo-judge", head_sha: SHA, run_started_at: STARTED, run_attempt: 1, head_commit };
  const page = JSON.stringify({ total_count: 1, workflow_runs: [run] });
  let reread = false;
  const fetch = (input: string | URL | Request): Promise<Response> => {
    const url = String(input);
    if (url.startsWith(`${API}/actions/runs?`)) return Promise.resolve(new Response(page, { status: 200 }));
    if (url === `${API}/actions/runs/100`) {
      reread = true;
      // The same run, not rerun: what GitHub answers is what the listing carried.
      return Promise.resolve(new Response(JSON.stringify(run), { status: 200 }));
    }
    if (url.startsWith(`${API}/actions/runs/100/artifacts`)) {
      const artifacts = [{ id: 7, name: "relevo-judge-report", size_in_bytes: 200, expired: false, created_at: "2026-12-14T10:05:00Z" }];
      return Promise.resolve(new Response(JSON.stringify({ artifacts }), { status: 200 }));
    }
    if (url.startsWith(`${API}/actions/artifacts/7/zip`)) return Promise.resolve(new Response(zipOf("report.json", REPORT)));
    return Promise.resolve(new Response("{}", { status: 599 }));
  };
  return { checks: new GithubChecks(new GithubApi({ token: TOKEN, fetch })), reread: () => reread };
}

/** Between the two caps: the listing reads it, a default-capped answer does not. */
const BETWEEN_CAPS = MAX_JSON_BYTES + 1024 * 1024;

describe("A5 · the re-read of the chosen run against a commit message the listing admitted", () => {
  it("control: the message sits between the two caps, and a 200 KB one gives the report", async () => {
    expect(BETWEEN_CAPS).toBeLessThan(MAX_RUN_PAGE_BYTES);
    const { checks, reread } = commitWithMessage(200_000);
    expect(await checks.judgeReport("javiercervilla/relief", SHA)).toBe(REPORT);
    expect(reread()).toBe(true);
  });

  it("H10: a 9 MiB commit message, one run never rerun, gives the report", async () => {
    const { checks } = commitWithMessage(BETWEEN_CAPS);
    // Observed: GithubError «github: workflow run: the answer is too large», after the listing read it.
    expect(await checks.judgeReport("javiercervilla/relief", SHA)).toBe(REPORT);
  });
});
