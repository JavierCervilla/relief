/**
 * Adversarial pass on RELE-57, round 2 (diff ff07e3e..803bc3d). The promise (README, «Servidor HTTP
 * del desk»): `RELEVO_RUNNER_URL` takes «http solo hacia loopback o hacia un nombre interno de una
 * sola etiqueta como `relevo-runner`»; the refusal itself says «http to a loopback or single-label
 * internal host».
 *
 * H3 (A6, input shape): a single-label name with an underscore is refused. `relevo_runner` is one
 * label, the WHATWG URL parser keeps it as is, and Docker's embedded DNS resolves it: Compose allows
 * `_` in service names and a Swarm stack names its services `<stack>_<service>`. The desk does not
 * start, with a message that says single-label hosts are allowed.
 *
 * Triage: ENDURECIMIENTO, with a doubt. The name is real, not built to break anything, but the
 * failure is closed and loud (the desk refuses to start, nothing in clear), the README's example is
 * `relevo-runner`, and https or a hyphen works. It is a fix-forward: the `it.fails` turns red once
 * fixed. The control shows the hyphenated name starts.
 *
 * Fixed in RELE-58: a single label may carry `_` inside it. H3 passes and stays as a permanent gate
 * (ratchet).
 */

import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { resolveJudgeWiring } from "../../../../src/http/judge-wiring.js";
import { SECRET } from "../../../runner-service/fixtures.js";

const GITHUB = { token: "github_pat_0123456789abcdefghij_ABCDEFGHIJ" };

function wiring(url: string) {
  return resolveJudgeWiring({
    RELEVO_RUNNER_URL: url,
    RELEVO_RUNNER_SECRET: SECRET,
    RELEVO_CLONE_DIR: resolve("."),
    RELEVO_DESK_CONFIG: resolve("desk.config.json"),
  }, GITHUB);
}

describe("H3 · plain http to a single-label name with an underscore", () => {
  it("control: the hyphenated single-label name starts", () => {
    const resolved = wiring("http://relevo-runner:8788");
    expect(resolved.ok && resolved.value?.runner.url).toBe("http://relevo-runner:8788");
  });

  it.each(["http://relevo_runner:8788", "http://relief_relevo-runner:8788"])(
    "%s, one label that only the internal DNS resolves, starts", (url) => {
      const resolved = wiring(url);
      // Observed: { ok: false, error: "RELEVO_RUNNER_URL must be an https base URL, or http to a
      // loopback or single-label internal host, ..." }
      expect(resolved.ok && resolved.value?.runner.url).toBe(url);
    });
});
