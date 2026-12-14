/**
 * Adversarial pass on RELE-56 (full pass on adc40db). The promise (CHANGELOG): «Una página de check
 * runs tiene su propio tope de tamaño (32 MiB, no los 8 MiB de las demás respuestas): cada run trae su
 * `output`»; a listing of workflow runs is read up to 10 full pages, and the report is that of the
 * latest run of `relevo-judge` on the commit.
 *
 * H8 (A5, N-large body; sibling of H4): a workflow run in GitHub's listing also carries text the desk
 * never reads and the API cannot filter out: `head_commit.message`, the whole commit message, repeated
 * in every run of the commit, next to two full repository objects. RELE-56 gave check-run pages their
 * own budget and left workflow-run pages on the 8 MiB of `MAX_JSON_BYTES`. A commit whose message is
 * about 75 KB (a squash of a long PR, release notes pasted by a bot) and that has 100 runs fills it:
 * the first page throws «the answer is too large» and the report is never read, for good.
 *
 * Triage: ENDURECIMIENTO. Both parts happen in real repos but rarely together, the failure is closed
 * (a throw, never a wrong report), it falls outside what RELE-56 promises (the cap it lifted is the
 * check runs'), and nothing builds `GithubChecks` into a running desk yet.
 *
 * Fixed in RELE-58: a page of workflow runs has its own budget, `MAX_RUN_PAGE_BYTES` (32 MiB). H8
 * passes and stays as a permanent gate (ratchet).
 */

import { deflateRawSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { GithubApi } from "../../../../src/desk/github/api.js";
import { GithubChecks } from "../../../../src/desk/github/checks.js";

const TOKEN = "ghs_0123456789abcdefghijABCDEFGHIJ";
const SHA = "9b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c3e5b7d";
const API = "https://api.github.com/repos/javiercervilla/relief";
const STARTED = "2026-12-14T10:00:00Z";
const REPORT = '{"verdict":"red"}';

/** A repository object as GitHub embeds it in a run: its `*_url` fields are most of its weight. */
const repository = Object.fromEntries([
  ["id", 1], ["full_name", "javiercervilla/relief"],
  ...Array.from({ length: 45 }, (_, i) => [`field_${i}_url`, `https://api.github.com/repos/javiercervilla/relief/endpoint-${i}{/number}`]),
]);

/** A squash of a long PR: one bullet per squashed commit. */
function message(bytes: number): string {
  const bullet = "* fix(runner): keep the cache entry when the install is retried\n\n";
  return `RELE-99: a long squash (#99)\n\n${bullet.repeat(Math.ceil(bytes / bullet.length))}`.slice(0, bytes);
}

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

/** A commit with 100 runs (the last one `relevo-judge`), each carrying the commit's message. */
function commitWithRuns(messageBytes: number): GithubChecks {
  const head_commit = { id: SHA, message: message(messageBytes), author: { name: "a", email: "a@example.com" } };
  const runs = Array.from({ length: 100 }, (_, i) => ({
    id: i + 1, name: i === 99 ? "relevo-judge" : `workflow ${i}`, head_sha: SHA, run_started_at: STARTED,
    head_commit, repository, head_repository: repository,
  }));
  const page1 = JSON.stringify({ total_count: 100, workflow_runs: runs });
  const fetch = (input: string | URL | Request): Promise<Response> => {
    const url = String(input);
    if (url.startsWith(`${API}/actions/runs?`)) {
      const page = new URL(url).searchParams.get("page");
      return Promise.resolve(new Response(page === "1" ? page1 : '{"workflow_runs":[]}', { status: 200 }));
    }
    // The run read again once its artifact is in hand (RELE-58): not rerun.
    if (url === `${API}/actions/runs/100`) return Promise.resolve(new Response(JSON.stringify(runs[99]), { status: 200 }));
    if (url.startsWith(`${API}/actions/runs/100/artifacts`)) {
      const artifacts = [{ id: 7, name: "relevo-judge-report", size_in_bytes: 200, expired: false, created_at: "2026-12-14T10:05:00Z" }];
      return Promise.resolve(new Response(JSON.stringify({ artifacts }), { status: 200 }));
    }
    if (url.startsWith(`${API}/actions/artifacts/7/zip`)) return Promise.resolve(new Response(zipOf("report.json", REPORT)));
    return Promise.resolve(new Response("{}", { status: 599 }));
  };
  return new GithubChecks(new GithubApi({ token: TOKEN, fetch }));
}

describe("A5 · a page of workflow runs carrying a long commit message against the JSON cap", () => {
  it("control: the same 100 runs with a short commit message give the report", async () => {
    expect(await commitWithRuns(200).judgeReport("javiercervilla/relief", SHA)).toBe(REPORT);
  });

  it("H8: 100 runs of a commit with a 75 KB message, one page, give the report", async () => {
    expect(await commitWithRuns(75_000).judgeReport("javiercervilla/relief", SHA)).toBe(REPORT);
  });
});
