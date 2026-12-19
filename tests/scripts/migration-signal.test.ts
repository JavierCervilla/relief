/**
 * RELE-76: the migration signal. A framework function retires in relief after 10 merged units in a
 * row that did not fall back to it; a fallback is a `Framework-Fallback: <function>` trailer on main.
 */

import { describe, expect, it } from "vitest";

import { argsOf, formatSignal, parseLog, readMergedLanes, readMergedPrs, signal } from "../../scripts/migration-signal.mjs";

const REPO = "javiercervilla/relief";
const RS = "\x1e";
const US = "\x1f";
const entry = (sha: string, subject: string, body = "") => `${sha}${US}${subject}${US}${subject}\n\n${body}${RS}`;

// Newest first, as `git log --first-parent` prints it.
const LOG = [
  entry("e5", "feat: five (#15)"),
  entry("e4", "feat: four (#14)"),
  entry("e3", "docs: not a unit (#13)"),
  entry("e2", "feat: three (#12)"),
  entry("e1", "fix: the judge (#11)", "* fix\n\nFramework-Fallback: guardian the desk was down\n"),
  entry("e0", "feat: two (#10)"),
  entry("d9", "feat: one (#9)", "Framework-Fallback: bootstrap M2 is the client\n"),
].join("\n");

describe("RELE-76 · the migration signal", () => {
  it("a guardian fallback followed by 3 units gives guardian 3/10 and leaves the others intact", () => {
    const units = new Set([9, 10, 11, 12, 14, 15]);
    const result = signal(parseLog(LOG), units);
    expect(formatSignal(result).split("\n").slice(0, 4)).toEqual([
      "seguimiento 6/10",
      "guardian 3/10",
      "merge 6/10",
      "hooks 6/10",
    ]);
  });

  it("the unit whose own PR falls back does not count for that function", () => {
    const result = signal(parseLog(LOG), new Set([11]));
    expect(result.functions.guardian).toMatchObject({ streak: 0, last_fallback: "e1" });
    expect(result.functions.hooks.streak).toBe(1);
  });

  it("a value outside the four functions is listed and resets nothing", () => {
    const result = signal(parseLog(LOG), new Set([9, 10]));
    expect(result.other).toEqual([{ sha: "d9", value: "bootstrap" }]);
    expect(result.functions.seguimiento.streak).toBe(2);
  });

  it("a trailer repeated by the squash message counts once", () => {
    const twice = entry("f1", "fix: x (#3)", "Framework-Fallback: bootstrap a\n\n* fix\n\nFramework-Fallback: bootstrap a\n");
    expect(parseLog(twice)).toEqual([{ sha: "f1", pr: 3, fallbacks: ["bootstrap"] }]);
  });

  it("a merged unit whose PR is not on main is unplaced and not counted", () => {
    const result = signal(parseLog(LOG), new Set([12, 99]));
    expect(result.unplaced).toEqual([99]);
    expect(result.functions.merge.streak).toBe(1);
  });

  it("reaching 10 says the function can retire", () => {
    const many = Array.from({ length: 10 }, (_, i) => entry(`a${i}`, `feat: ${i} (#${100 + i})`)).join("\n");
    const result = signal(parseLog(many), new Set(Array.from({ length: 10 }, (_, i) => 100 + i)));
    expect(formatSignal(result)).toContain("guardian 10/10 ready");
  });
});

type Call = { url: string; init: RequestInit | undefined };

function fakeDesk(pages: Record<string, { status: number; body: unknown }[]>) {
  const calls: Call[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const path = url.replace("https://desk.test", "");
    const next = pages[path]?.shift();
    if (next === undefined) throw new Error(`unexpected ${path}`);
    return new Response(JSON.stringify(next.body), { status: next.status });
  };
  return { calls, fetch };
}

const sub = (verdict: string | null, n: number) => ({ verdict, pr_url: `https://github.com/JavierCervilla/relief/pull/${n}` });
const UNITS = "/desk/v1/units?state=merged&repo=javiercervilla%2Frelief";

describe("RELE-76 · reading the desk", () => {
  it("pages the merged units, waits on a 429 and keeps the ACCEPTED PR of each", async () => {
    const desk = fakeDesk({
      [UNITS]: [{ status: 200, body: { units: [{ id: "U-1" }], next_cursor: "c1" } }],
      [`${UNITS}&cursor=c1`]: [
        { status: 429, body: { error: "rate_limited", retry_after_s: 3 } },
        { status: 200, body: { units: [{ id: "U-2" }], next_cursor: null } },
      ],
      "/desk/v1/units/U-1/submissions": [{ status: 200, body: { submissions: [sub("REJECTED", 7), sub("ACCEPTED", 8)] } }],
      "/desk/v1/units/U-2/submissions": [{ status: 200, body: { submissions: [sub("ACCEPTED", 12)] } }],
    });
    const waits: number[] = [];
    const prs = await readMergedPrs({
      url: "https://desk.test/",
      token: "secret-token",
      repo: REPO,
      fetch: desk.fetch,
      sleep: async (ms: number) => void waits.push(ms),
    });
    expect([...prs].sort()).toEqual([12, 8]);
    expect(waits).toContain(3000);
    expect(desk.calls.every((c) => c.init?.method === "GET")).toBe(true);
    expect(desk.calls[0]?.init?.headers).toMatchObject({ authorization: "Bearer secret-token" });
  });

  it("an ACCEPTED PR of another repo is not ours", async () => {
    const desk = fakeDesk({
      [UNITS]: [{ status: 200, body: { units: [{ id: "U-1" }], next_cursor: null } }],
      "/desk/v1/units/U-1/submissions": [
        { status: 200, body: { submissions: [{ verdict: "ACCEPTED", pr_url: "https://github.com/someone/else/pull/3" }] } },
      ],
    });
    const prs = await readMergedPrs({ url: "https://desk.test", token: "t", repo: REPO, fetch: desk.fetch, sleep: async () => {} });
    expect(prs.size).toBe(0);
  });

  it("a unit whose ACCEPTED submission is past the listed ones stops the count instead of dropping it", async () => {
    const desk = fakeDesk({
      [UNITS]: [{ status: 200, body: { units: [{ id: "U-1" }], next_cursor: null } }],
      "/desk/v1/units/U-1/submissions": [{ status: 200, body: { submissions: [sub("REJECTED", 4)], more: true } }],
    });
    const read = readMergedPrs({ url: "https://desk.test", token: "t", repo: REPO, fetch: desk.fetch, sleep: async () => {} });
    await expect(read).rejects.toThrow(/U-1/);
  });

  it("a desk error stops the count and never shows the token", async () => {
    const desk = fakeDesk({ [UNITS]: [{ status: 401, body: { error: "unauthorized", message: "secret-token is bad" } }] });
    const read = readMergedPrs({ url: "https://desk.test", token: "secret-token", repo: REPO, fetch: desk.fetch, sleep: async () => {} });
    await expect(read).rejects.toThrow(/401/);
    await expect(read).rejects.not.toThrow(/secret-token/);
  });
});

describe("RELE-82 · the chore lane counts apart", () => {
  it("3 chores accepted and merged after a guardian fallback leave guardian at the units with a red test", () => {
    const result = signal(parseLog(LOG), new Set([12]), new Set([14, 15, 9]));
    expect(result.functions.guardian.streak).toBe(1);
    expect(result.chores).toBe(3);
    expect(formatSignal(result)).toContain("chore lane: 3 merged, not counted");
  });

  it("no chore, no line", () => {
    expect(formatSignal(signal(parseLog(LOG), new Set([12])))).not.toContain("chore lane");
  });

  it("reading the desk splits the merged units by lane", async () => {
    const desk = fakeDesk({
      [UNITS]: [{ status: 200, body: { units: [{ id: "U-1", kind: "fix" }, { id: "U-2", kind: "chore" }], next_cursor: null } }],
      "/desk/v1/units/U-1/submissions": [{ status: 200, body: { submissions: [sub("ACCEPTED", 8)] } }],
      "/desk/v1/units/U-2/submissions": [{ status: 200, body: { submissions: [sub("ACCEPTED", 9)] } }],
    });
    const lanes = await readMergedLanes({ url: "https://desk.test", token: "t", repo: REPO, fetch: desk.fetch, sleep: async () => {} });
    expect([...lanes.units]).toEqual([8]);
    expect([...lanes.chores]).toEqual([9]);
  });
});

describe("RELE-76 · arguments", () => {
  it("--repo or --ref without a value is a usage error", () => {
    expect(() => argsOf(["--repo"])).toThrow(/missing value for --repo/);
    expect(() => argsOf(["--ref", "--json"])).toThrow(/missing value for --ref/);
    expect(argsOf(["--repo", "o/n", "--json"])).toEqual({ repo: "o/n", ref: "origin/main", json: true });
  });
});
