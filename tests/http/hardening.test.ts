/**
 * RELE-9 round 2: the rules the verificador and seguridad asked to see tested — the default host,
 * strict UTF-8, agent headers on every agent route, response headers, join for every scope, repeated
 * headers, timeouts, and what a release leaves for the next agent.
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { LeasedUnitSchema } from "../../src/desk/protocol.js";
import { UnitViewSchema } from "../../src/desk/readings.js";
import { DEFAULT_HOST, resolveConfig } from "../../src/http/config.js";
import { unitFixture } from "../desk/store/helpers.js";
import { agentHeaderLines, DeskHttp, JOIN, rawRequest } from "./helpers.js";

let desk: DeskHttp;
beforeEach(async () => {
  desk = await DeskHttp.start();
  desk.store.seed(unitFixture(1));
});
afterEach(() => desk.close());

describe("configuration", () => {
  it("listens on 127.0.0.1 unless RELEVO_HOST says otherwise", () => {
    expect(resolveConfig({ RELEVO_DB: "d.db" }, "/j.md")).toEqual({
      ok: true,
      config: { db: "d.db", port: 8787, host: "127.0.0.1", joinPath: "/j.md", login: null, github: null },
    });
    expect(DEFAULT_HOST).toBe("127.0.0.1");
    const custom = resolveConfig({ RELEVO_DB: "d.db", RELEVO_HOST: "0.0.0.0", RELEVO_PORT: "0" }, "/j.md");
    expect(custom).toMatchObject({ ok: true, config: { host: "0.0.0.0", port: 0 } });
    expect(resolveConfig({}, "/j.md").ok).toBe(false);
    expect(resolveConfig({ RELEVO_DB: "d.db", RELEVO_PORT: "99999" }, "/j.md").ok).toBe(false);
  });

  it("the JOIN.md hash is the sha256 hex of the file's bytes", () => {
    expect(JOIN.sha256).toBe(createHash("sha256").update(readFileSync("JOIN.md")).digest("hex"));
  });

  it("bounds how long a request may take, headers included", () => {
    expect(desk.server.requestTimeout).toBe(30_000);
    expect(desk.server.headersTimeout).toBe(10_000);
  });
});

describe("request bodies and headers", () => {
  it("a body that is not valid UTF-8 is 400, not repaired", async () => {
    const token = desk.agent("alice");
    const lease = LeasedUnitSchema.parse((await desk.next(token)).body).lease.id;
    const body = Buffer.concat([
      Buffer.from(`{"lease_id":"${lease}","reason":"other","tried":"bad `),
      Buffer.from([0xff, 0xfe]),
      Buffer.from('"}'),
    ]);
    const answer = await desk.call("POST", "/desk/v1/release", { token, raw: body });
    expect(answer.status).toBe(400);
  });

  it("an agent reading a unit sends its context headers, and a stale JOIN.md is 409 there too", async () => {
    const token = desk.agent("alice");
    const path = "/desk/v1/units/U-relief-0001";
    expect((await desk.call("GET", path, { token, agent: false })).status).toBe(400);
    const stale = await desk.call("GET", path, { token, headers: { "x-relevo-join-sha256": "1".repeat(64) } });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toBe("join_outdated");
    expect((await desk.call("GET", path, { token })).status).toBe(200);
    expect((await desk.call("GET", "/desk/v1/units/U-relief-0099", { token })).status).toBe(404);
  });

  it("a repeated Authorization is 401, and a repeated X-Relevo-* header is 400", async () => {
    const token = desk.agent("alice");
    const twice = `Authorization: Bearer ${token}\r\n`;
    const auth = await rawRequest(desk.port, `GET /desk/v1/status HTTP/1.1\r\nHost: d\r\n${agentHeaderLines(token, twice)}`);
    expect(auth.status).toBe(401);
    desk.ms += 2_000;
    const model = await rawRequest(
      desk.port,
      `GET /desk/v1/status HTTP/1.1\r\nHost: d\r\n${agentHeaderLines(token, "X-Relevo-Model: other\r\n")}`,
    );
    expect(model.status).toBe(400);
  });

  it("an Idempotency-Key shaped like a desk token is refused", async () => {
    const token = desk.agent("alice");
    expect((await desk.next(token, {}, { idem: token })).status).toBe(400);
  });
});

describe("responses", () => {
  it("every response says no-store and nosniff", async () => {
    const token = desk.agent("alice");
    const reader = desk.tokens.mint("reader");
    const answers = [
      await desk.call("GET", "/desk/v1/status", { token }),
      await desk.call("GET", "/desk/v1/status", { token, burst: true }),
      await desk.call("GET", "/desk/v1/join", { token: reader, agent: false }),
      await desk.call("GET", "/desk/v1/status"),
      await desk.call("GET", "/desk/v1/nope", { token }),
    ];
    expect(answers.map((a) => a.status)).toEqual([200, 429, 200, 401, 404]);
    for (const answer of answers) {
      expect(answer.headers["cache-control"]).toBe("no-store");
      expect(answer.headers["x-content-type-options"]).toBe("nosniff");
    }
  });

  it("join is served to reader and human tokens", async () => {
    for (const scope of ["reader", "human"] as const) {
      const answer = await desk.call("GET", "/desk/v1/join", { token: desk.tokens.mint(scope), agent: false });
      expect(answer.status).toBe(200);
      expect(answer.headers["x-relevo-join-sha256"]).toBe(JOIN.sha256);
    }
  });

  it("Retry-After rounds the wait up", async () => {
    const token = desk.agent("alice");
    await desk.call("GET", "/desk/v1/status", { token });
    desk.ms += 500;
    const answer = await desk.call("GET", "/desk/v1/status", { token, burst: true });
    expect(answer.headers["retry-after"]).toBe("2");
  });

  it("two reader tokens have their own budgets", async () => {
    const one = desk.tokens.mint("reader");
    const two = desk.tokens.mint("reader");
    await desk.call("GET", "/desk/v1/join", { token: one, agent: false });
    expect((await desk.call("GET", "/desk/v1/join", { token: two, agent: false, burst: true })).status).toBe(200);
  });
});

describe("what a release leaves for the next agent", () => {
  it("the attempt carries the model and harness of the release request", async () => {
    const token = desk.agent("alice");
    const lease = LeasedUnitSchema.parse((await desk.next(token)).body).lease.id;
    const headers = { "x-relevo-model": "release-model", "x-relevo-harness": "release-harness" };
    const body = { lease_id: lease, reason: "other", tried: "read the spec twice" };
    expect((await desk.call("POST", "/desk/v1/release", { token, body, headers })).status).toBe(200);
    const read = await desk.call("GET", "/desk/v1/units/U-relief-0001", { token: desk.tokens.mint("reader"), agent: false });
    const unit = UnitViewSchema.parse(read.body);
    expect(unit.failed_attempts.at(-1)).toMatchObject({
      lease_id: lease,
      model: "release-model",
      harness: "release-harness",
      tried: "read the spec twice",
    });
  });
});
