import { describe, expect, it } from "vitest";

import { RejectRequestSchema } from "../../../src/desk/decide-protocol.js";
import { noteProblem } from "./note.js";

const SHRUG = "Not a real failure \u{1F937}\u200D\u2642\uFE0F the assertion.";
const desk = (note: string) => RejectRequestSchema.shape.note.safeParse(note);

describe("a reject note, against the desk's rule", () => {
  it("takes what the desk takes: text, lines, a plain emoji, blank", () => {
    for (const note of ["Wrong failure.\nSee the excerpt.", "ok \u{1F44D}", ""]) {
      expect(noteProblem(note)).toBeNull();
    }
    expect(noteProblem("   ")).toBeNull();
  });

  it("names the invisible character in an emoji and where it is", () => {
    expect(desk(SHRUG).success).toBe(false);
    expect(noteProblem(SHRUG)).toEqual({
      kind: "hidden", codepoint: "U+200D", at: 21,
      before: "a real failure \u{1F937}",
    });
  });

  it("finds a pasted soft hyphen", () => {
    const got = noteProblem("The mes\u00ADsage text.");
    expect(got).toMatchObject({ kind: "hidden", codepoint: "U+00AD", at: 8 });
  });

  it("refuses a password in a URL as a credential", () => {
    const got = noteProblem("Clone it from https://me:hunter2@example.com");
    expect(got).toEqual({ kind: "credential" });
  });
});
