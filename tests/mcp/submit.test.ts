/**
 * `desk_submit` (RELE-11): a thin layer over `POST /desk/v1/submit` and, with `submission_id` alone,
 * `GET /desk/v1/submissions/:id`. It decides nothing; each step's detail (it names files an agent
 * chose) reaches the model only fenced.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { loadDeskConfig } from "../../src/desk/config.js";
import { ExecGitPort } from "../../src/desk/git-port.js";
import { leaseBranch } from "../../src/desk/store/desk-store.js";
import { buildRepo, FakeJudgeChecks, FakeForge, PR_URL, unitOf, type Built } from "../desk/judge/scenarios.js";
import { noncesOf, splitFences } from "../support/fences.js";
import { McpHarness } from "./harness.js";

let built: Built;
let forge: FakeForge;
let h: McpHarness;
let lease = "";

beforeAll(() => {
  built = buildRepo();
});
afterAll(() => built.repo.dispose());
beforeEach(async () => {
  forge = new FakeForge();
  const judge = { config: loadDeskConfig("desk.config.json"), git: new ExecGitPort(built.repo.dir), forge, checks: new FakeJudgeChecks() };
  h = await McpHarness.start("alice", fetch, {}, judge);
  h.desk.store.seed(unitOf(built));
  await h.call("desk_join");
  lease = /"id": "(L-[0-9A-Za-z]+)"/.exec((await h.call("desk_next")).text)?.[1] ?? "";
  h.sent.length = 0;
});
afterEach(() => h.close());

const submissionOf = (text: string): string => /"submission_id": "(S-[0-9A-Za-z]+)"/.exec(text)?.[1] ?? "";

describe("desk_submit", () => {
  it("submits with an Idempotency-Key it names, and repeating that key gives the same submission", async () => {
    forge.open(PR_URL, leaseBranch(lease), built.heads.good);
    const out = await h.call("desk_submit", { lease_id: lease, pr_url: PR_URL, head_sha: built.heads.good });
    expect(out.isError).toBe(false);
    expect(out.text).toMatch(/^The desk answered HTTP 202 to POST \/desk\/v1\/submit with Idempotency-Key [0-9a-f-]{36}\./);
    const key = /Idempotency-Key ([0-9a-f-]{36})/.exec(out.text)?.[1] ?? "";
    expect(h.sent[0]?.headers.get("idempotency-key")).toBe(key);
    const again = await h.call("desk_submit", { lease_id: lease, pr_url: PR_URL, head_sha: built.heads.good, idempotency_key: key });
    expect(submissionOf(again.text)).toBe(submissionOf(out.text));
  });

  it("with submission_id alone reads the verdict, every step detail fenced with one nonce", async () => {
    forge.open(PR_URL, leaseBranch(lease), built.heads.github);
    const sent = await h.call("desk_submit", { lease_id: lease, pr_url: PR_URL, head_sha: built.heads.github });
    const out = await h.call("desk_submit", { submission_id: submissionOf(sent.text) });
    expect(out.isError).toBe(false);
    expect(h.sent.map((s) => `${s.method} ${s.path}`)).toEqual([
      "POST /desk/v1/submit",
      `GET /desk/v1/submissions/${submissionOf(sent.text)}`,
    ]);
    const [nonce] = noncesOf(out.text);
    const { outside, inside } = splitFences(out.text, nonce ?? "");
    expect(outside).toContain('"reason": "protected_path"');
    expect(outside).not.toContain(".github/workflows");
    expect(inside).toEqual([expect.stringContaining("protected path: .github/workflows/ci.yml")]);
  });

  it("sends nothing without the three fields, or with submission_id mixed with them", async () => {
    for (const args of [
      { lease_id: lease, pr_url: PR_URL },
      { submission_id: "S-0000000000", lease_id: lease },
      { submission_id: "S-0000000000", idempotency_key: "some-key-123" },
    ]) {
      const out = await h.call("desk_submit", args);
      expect(out).toEqual({ isError: true, text: expect.stringContaining("desk_submit takes") });
    }
    expect(h.sent).toEqual([]);
  });

  it("a desk error comes back as the desk's answer", async () => {
    const out = await h.call("desk_submit", { submission_id: "S-0000000000" });
    expect(out.isError).toBe(true);
    expect(out.text).toContain('"error": "not_found"');
  });
});
