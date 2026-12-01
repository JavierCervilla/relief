import { describe, expect, it } from "vitest";

import { looksLikeCredential, RepoGlobSchema } from "../../src/desk/primitives.js";

// Fix forward of RELE-5 (verificador): each case below is the only one that turns red when its
// guard is removed (mutations DK53-DK55).
describe("A1 — a glob reaches .git whatever the case of its letters", () => {
  it.each([".GIT*/config", ".G?T/config", ".Git/hooks/*"])("%s is refused (literal letters fold case)", (glob) => {
    expect(RepoGlobSchema.safeParse(glob).success).toBe(false);
  });

  it.each([".[G]it/config", ".[GH]IT/config", ".g[I]t/hooks/*"])("%s is refused (a class folds case)", (glob) => {
    expect(RepoGlobSchema.safeParse(glob).success).toBe(false);
  });

  it("a class or wildcard that cannot reach .git still passes", () => {
    expect(RepoGlobSchema.safeParse("src/[A-Z]*.ts").success).toBe(true);
    expect(RepoGlobSchema.safeParse(".github/**").success).toBe(true);
  });
});

describe("I10 — a fine-grained GitHub token is a credential", () => {
  it("github_pat_ is caught on its own prefix", () => {
    expect(looksLikeCredential("token github_pat_11ABCDEFG0123456789_abcdefghijklmnop")).toBe(true);
    expect(looksLikeCredential("see the github page")).toBe(false);
  });
});
