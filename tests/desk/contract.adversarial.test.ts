/**
 * Adversarial pass on `relevo.desk/v1` (RELE-5, qa-adversario).
 *
 * Each `it.fails` is a reproduced break: its body asserts the behaviour the contract promises, so
 * it fails today and CI stays green while it is open. When the break is fixed the test starts to
 * pass, `it.fails` turns red, and whoever fixed it flips it to `it` so it stays as a gate.
 * The plain `it` blocks pin attacks that held.
 */

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { DEFINITIONS, SHAPE_ONLY } from "../../src/desk/json-schema.js";
import {
  GitRefSchema,
  PullRequestUrlSchema,
  RepoGlobSchema,
  RepoPathSchema,
  RepoSchema,
  Timestamp,
  untrustedBlock,
  untrustedLine,
} from "../../src/desk/primitives.js";
import { LeasedUnitSchema } from "../../src/desk/protocol.js";
import { UnitSchema } from "../../src/desk/unit.js";
import { LINEAR_AT_4X, growth } from "../support/growth.js";

type Json = Record<string, any>;

const example = (file: string): Json =>
  JSON.parse(readFileSync(`docs/contracts/examples/${file}`, "utf8")) as Json;

const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

// A full-length fake Anthropic key with no underscore, so it fits every ASCII-only field.
const FAKE_KEY = "sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";

describe("A2 over-block — the credential filter rejects ordinary kebab-case text", () => {
  // `sk-[A-Za-z0-9_-]{20,}` has no left boundary: «desk-», «task-», «risk-», «disk-» match it.
  // test_id must name the real test, so the proposer cannot rephrase it.
  it("a test_id or summary with a «desk-…»/«task-…» word is not a credential", () => {
    const line = untrustedLine(300);
    expect(ok(line, "tests/desk-lease-expiry-regression.test.ts > expires")).toBe(true);
    expect(ok(line, "task-queue-handles-concurrent-leases")).toBe(true);
    expect(ok(line, "Fix the risk-assessment-checklist-items export")).toBe(true);
  });
});

describe("A2 under-match — I10 misses model credentials of other providers", () => {
  it("free text rejects Hugging Face, xAI and Groq keys", () => {
    const block = untrustedBlock(2048);
    expect(ok(block, "HF_TOKEN=hf_AbCdEfGhIjKlMnOpQrStUvWxYz01234567")).toBe(false);
    expect(ok(block, "XAI_API_KEY=xai-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789")).toBe(false);
    expect(ok(block, "GROQ_API_KEY=gsk_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789")).toBe(false);
  });
});

describe("A7 I10 — structured fields carry a model credential verbatim", () => {
  it("no path, glob, ref, repo or PR URL field accepts an Anthropic key", () => {
    expect(ok(RepoPathSchema, `${FAKE_KEY}.txt`)).toBe(false);
    expect(ok(RepoGlobSchema, `${FAKE_KEY}/*`)).toBe(false);
    expect(ok(GitRefSchema, FAKE_KEY)).toBe(false);
    expect(ok(RepoSchema, `x/${FAKE_KEY}`)).toBe(false);
    expect(ok(PullRequestUrlSchema, `https://github.com/x/${FAKE_KEY}/pull/1`)).toBe(false);
  });
});

describe("A1 — «nothing under .git» is bypassed with glob metacharacters", () => {
  it("a glob that matches .git/ is rejected like the literal one", () => {
    expect(ok(RepoGlobSchema, ".git/hooks/*")).toBe(false);
    expect(ok(RepoGlobSchema, ".github/**")).toBe(true);
    expect(ok(RepoGlobSchema, "**/*.ts")).toBe(true);
    for (const glob of ["{.git,src}/hooks/*", ".git*/config", ".gi?/config", "[.]git/hooks/*", ".git./config"]) {
      expect(ok(RepoGlobSchema, glob), glob).toBe(false);
    }
  });
});

describe("A3 I1 — next can hand out a lease the unit could not have had", () => {
  const leased = () => example("NextResponse.leased.json");

  it("a lease is not issued before its unit was approved", () => {
    const body = leased();
    body.unit.approval.approved_at = "2026-12-01T12:00:00Z"; // two hours after issued_at
    expect(ok(LeasedUnitSchema, body)).toBe(false);
  });

  // Decision (orchestrator, RELE-5 round 3): a repeated `next` with the same Idempotency-Key returns
  // the same lease (I3), which may have been beaten since, so the schema cannot tell a fresh lease
  // from a re-issued one. The store owns «expires_at = last beat + ttl_s» (RELE-6). Pinned here so
  // the decision is visible; the store's test is the gate.
  it("expiry against ttl_s is the store's rule, not the contract's", () => {
    const body = leased();
    body.lease.expires_at = "2026-12-01T10:45:00Z";
    expect(ok(LeasedUnitSchema, body)).toBe(true);
  });

  it("next only hands out a unit in state leased", () => {
    const body = leased();
    body.unit.state = "submitted";
    expect(ok(LeasedUnitSchema, body)).toBe(false);
  });
});

describe("A11 JSON Schema vs Zod — the schema says it is the shape, not the rules", () => {
  // Decision (RELE-5 round 3): Zod refinements cannot be emitted as JSON Schema, so the committed
  // schema states in its own $comment that passing it does not mean the desk accepts the value.
  it("the committed schema tells a non-TS client it is shape only", () => {
    const schema = JSON.parse(readFileSync("docs/contracts/relevo.desk.v1.schema.json", "utf8")) as Json;
    expect(schema.$comment).toBe(SHAPE_ONLY);
    expect(SHAPE_ONLY).toMatch(/does not mean the desk accepts/);
    expect(ok(UnitSchema, { ...example("Unit.approved.json"), allowed_paths: ["../../etc/passwd"] })).toBe(false);
  });
});

describe("A2 — zero-width joiners", () => {
  // Decision (RELE-5 round 4): every ZWJ is refused, also between pictographs. The exemption the
  // repo's unicode gate makes cannot tell a real emoji sequence from two glyphs with an invisible
  // joiner between them, which is a hidden bit per pair (adversarial round 2). Stricter than the gate,
  // on purpose: a unit spec loses an emoji, not a meaning.
  it("every ZWJ is refused, even between pictographs", () => {
    expect(ok(untrustedLine(600), "Thanks \u{1F468}\u200D\u{1F4BB}")).toBe(false);
    expect(ok(untrustedLine(600), "a\u200Db")).toBe(false);
  });

  // Decision (RELE-5 round 3): ZWNJ stays refused, at parity with check-unicode-safety.mjs, which
  // flags it as zero-width. Persian prose is not what a unit spec carries; widen it with the gate.
  it("ZWNJ stays refused, at parity with the repo's unicode gate", () => {
    expect(ok(untrustedLine(600), "a\u200Cb")).toBe(false);
  });
});

describe("attacks that held", () => {
  const unit = () => example("Unit.approved.json");

  it("prototype keys are unknown keys of a strict object", () => {
    const raw = JSON.stringify(unit());
    for (const key of ["__proto__", "constructor", "prototype"]) {
      const body = JSON.parse(raw.replace('{"schema"', `{"${key}":{"polluted":1},"schema"`));
      expect(Object.keys(body)).toContain(key);
      expect(ok(UnitSchema, body), key).toBe(false);
    }
  });

  it("numbers: 3.0 is 3, -0 and huge ints are not a credit weight", () => {
    const u = unit();
    u.credit_weight = JSON.parse("3.0");
    expect(ok(UnitSchema, u)).toBe(true);
    for (const w of [-0, 1e300, Number.MAX_SAFE_INTEGER + 2, Infinity]) {
      expect(ok(UnitSchema, { ...u, credit_weight: w }), String(w)).toBe(false);
    }
  });

  it("datetimes: offsets, leap seconds, impossible dates and missing seconds are rejected", () => {
    for (const ts of [
      "2026-01-01T00:00:00+02:00",
      "2026-12-31T23:59:60Z",
      "2026-02-29T00:00:00Z",
      "2026-02-30T00:00:00Z",
      "2026-01-01T00:00Z",
    ]) {
      expect(ok(Timestamp, ts), ts).toBe(false);
    }
  });

  it("full-width and homoglyph lookalikes never reach an ASCII-only field", () => {
    expect(ok(RepoPathSchema, "src／..／etc")).toBe(false);
    expect(ok(RepoPathSchema, "．git/config")).toBe(false);
    expect(ok(PullRequestUrlSchema, "https://gіthub.com/a/b/pull/1")).toBe(false);
    expect(ok(PullRequestUrlSchema, "https://github.com/a/b/pull/1\n")).toBe(false);
    expect(ok(RepoSchema, "a/..")).toBe(false);
  });

  it("size caps count code points in Zod and in the JSON Schema alike", () => {
    expect(ok(untrustedLine(600), "\u{1F642}".repeat(600))).toBe(true);
    expect(ok(untrustedLine(600), "\u{1F642}".repeat(601))).toBe(false);
  });

  it("CJK, Arabic and keycap emoji pass the hidden-codepoint filter", () => {
    for (const s of ["修复登录测试", "إصلاح", "1️⃣"]) {
      expect(ok(untrustedLine(600), s), s).toBe(true);
    }
  });

  it("every definition still validates its own examples", () => {
    expect(ok(DEFINITIONS.NextResponse, example("NextResponse.leased.json"))).toBe(true);
  });
});

describe("Round 2 — re-attack on the fixes of db38a04", () => {
  it("A1 a brace group that spans a / cannot reach .git", () => {
    // Braces expand before the path is split: `{.git/hooks,src}/*` is `.git/hooks/*` and `src/*`
    // (node's path.matchesGlob matches `.git/hooks/x` with it). The fix expands per segment.
    expect(ok(RepoGlobSchema, "{.git/hooks,src}/*")).toBe(false);
    expect(ok(RepoGlobSchema, "{src,.git/info}/*")).toBe(false);
  });

  it("A1 a brace alternative cannot make an absolute or -leading segment", () => {
    // Pre-existing, same root cause: segment rules run before expansion.
    // `{,src}/x` expands to `/x` (path.matchesGlob("/x", "{,src}/x") is true), `{-rf,src}` to `-rf`.
    expect(ok(RepoGlobSchema, "{,src}/x")).toBe(false);
    expect(ok(RepoGlobSchema, "{-rf,src}")).toBe(false);
  });

  it("A2 I9 a ZWJ between two pictographs that do not join is a hidden bit", () => {
    // Not an emoji ZWJ sequence: it renders as two separate glyphs and the ZWJ is invisible, so the
    // presence or absence of one between each pair carries a payload a reviewer cannot see.
    const bits = "\u{1F600}\u200D\u{1F600}\u{1F600}\u200D\u{1F600}";
    expect(ok(untrustedLine(600), bits)).toBe(false);
    expect(ok(untrustedLine(600), "Copyright \u00A9\u200D\u2122")).toBe(false);
  });

  it("A7 I10 one leading character hides a key from the left boundary", () => {
    // The boundary class includes `_`, `-` and alphanumerics, so a key glued to one of them passes,
    // verbatim, in a structured field and in free text.
    expect(ok(RepoPathSchema, `_${FAKE_KEY}.txt`)).toBe(false);
    expect(ok(untrustedLine(300), `TOKEN_${FAKE_KEY}`)).toBe(false);
  });
});

describe("Round 3 — re-attack on the fixes of e334935", () => {
  it("A1 a glob cannot match a .git alias that the path schema refuses (.git.. on NTFS)", () => {
    // isGitDirName strips every trailing dot, but segmentIsUnsafe only probes `.git` and `.git.`:
    // `.git??` and `.git.?` match `.git..` (path.matchesGlob agrees) and match neither probe.
    expect(ok(RepoPathSchema, ".git../config")).toBe(false); // refused today, as the alias it is
    for (const glob of [".git??/config", ".git.?/config", ".git.[.]/config"]) {
      expect(ok(RepoGlobSchema, glob), glob).toBe(false);
    }
  });

  it("A2 over-block — a kebab word «sk» is a word, as «desk» and «task» are", () => {
    // `-` now counts as a left boundary, so a slug with an «-sk-» segment followed by 20+
    // characters reads as a key again: the round-1 false positive, one hyphen further.
    expect(ok(untrustedLine(300), "redacts-sk-prefixed-tokens-in-logs")).toBe(true);
  });
});

describe("Round 4 — re-attack on the fixes of 08bc69d", () => {
  it("A6 a hostile glob is validated in linear time (no catastrophic backtracking)", () => {
    // segmentIsUnsafe now tests each segment's RegExp against `.git` plus up to segment.length
    // dots. A segment `.*.*.*…q` becomes `^\.[^/]*\.[^/]*…q$`, which backtracks polynomially in
    // the number of stars against `.git.....`. Measured: 30 chars 116 ms, 34 chars 1.8 s,
    // 38 chars 24 s, 42 chars over 90 s; a proposal carries up to 200 globs. `..` is never
    // written, so the earlier refines do not stop it, and Zod runs every refine anyway.
    // Four times the stars with the shared 4x bound, like the other growth tests: linear is ~4 here. The
    // first version compared 13 with 26 stars against a bound of 4, the quadratic boundary itself,
    // and CI measured 4.07 on the linear code. The old regex is gone from the code base, so the size
    // no longer has to stay small enough for it to finish.
    const check = (stars: number) => () => void RepoGlobSchema.safeParse(`src/.${"*.".repeat(stars)}q`);
    expect(growth(check(13), check(52))).toBeLessThan(LINEAR_AT_4X);
  });
});
