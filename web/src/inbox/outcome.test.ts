import { describe, expect, it } from "vitest";

import type { ErrorBody, Result } from "../api/call.js";
import type { Decided } from "../api/units.js";
import { translate } from "../i18n/i18n.js";
import { outcomeOf } from "./outcome.js";

const ID = "U-relief-0012";
const D = `D-${"c4".repeat(16)}`;
const HASH = "4".repeat(64);

function refused(status: number, error: ErrorBody | null): Result<Decided> {
  return { ok: false, status, error };
}
const body = (error: ErrorBody["error"], extra: Partial<ErrorBody> = {}) =>
  ({ error, message: "m", ...extra }) as ErrorBody;
const said = (o: ReturnType<typeof outcomeOf>) => translate("en", o.key, o.vars);

describe("the answer to a decision", () => {
  it("published: the row leaves and the region says where it went", () => {
    const data = { unit_id: ID, state: "open", decision_id: D } as const;
    const o = outcomeOf("publish", ID, { ok: true, status: 200, data });
    expect(o).toMatchObject({ effect: "leave", tone: "done" });
    expect(said(o)).toBe(`Published ${ID} → open · ${D}`);
  });

  it("rejected: the same, as a rejection", () => {
    const data = { unit_id: ID, state: "withdrawn", decision_id: D } as const;
    const o = outcomeOf("reject", ID, { ok: true, status: 200, data });
    expect(said(o)).toBe(`Rejected ${ID} → withdrawn · ${D}`);
  });

  it("stale_hash: read the unit again and sign again", () => {
    const o = outcomeOf("publish", ID,
      refused(409, body("stale_hash", { approval_hash: HASH })));
    expect(o).toMatchObject({ effect: "reread", tone: "changed" });
  });

  it("already_decided: the row leaves, naming the decision", () => {
    const o = outcomeOf("publish", ID,
      refused(409, body("already_decided", { decision_id: D })));
    expect(o).toMatchObject({ effect: "leave", tone: "notice" });
    expect(said(o)).toContain(D);
  });

  it("wrong_state: the row leaves, naming the state", () => {
    const o = outcomeOf("reject", ID,
      refused(409, body("wrong_state", { state: "open" })));
    expect(o.effect).toBe("leave");
    expect(said(o)).toContain("open");
  });

  it("401: the session ended", () => {
    const o = outcomeOf("publish", ID, refused(401, body("unauthorized")));
    expect(o.effect).toBe("expire");
  });

  it("no answer or a 5xx: retry, with the code", () => {
    expect(outcomeOf("publish", ID, refused(0, null)).effect).toBe("retry");
    const down = outcomeOf("publish", ID, refused(503, body("unavailable")));
    expect(down.effect).toBe("retry");
    expect(said(down)).toContain("503");
    const odd = outcomeOf("publish", ID, refused(502, null));
    expect(said(odd)).toContain("502");
  });

  it("429: retry, saying when", () => {
    const o = outcomeOf("publish", ID,
      refused(429, body("rate_limited", { retry_after_s: 6 })));
    expect(o.effect).toBe("retry");
    expect(said(o)).toContain("6");
  });

  it("any other refusal: told, with status and code, no retry", () => {
    const o = outcomeOf("publish", ID, refused(403, body("forbidden_scope")));
    expect(o).toMatchObject({ effect: "stay", tone: "error" });
    expect(said(o)).toContain("forbidden_scope");
  });

  it("a 400 on a decision with a note: the note was refused, in words", () => {
    const o = outcomeOf("reject", ID, refused(400, body("bad_request")), true);
    expect(o).toMatchObject({ effect: "stay", tone: "error" });
    expect(said(o)).toContain("refused the note");
    const bare = outcomeOf("reject", ID, refused(400, body("bad_request")));
    expect(said(bare)).toBe("The desk refused it (400 bad_request).");
  });
});
