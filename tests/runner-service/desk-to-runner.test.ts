/**
 * End to end (RELE-57): a proposal to the desk runs its red test through
 * `HttpRunner` on a real `relevo-runner` server, whose Docker runner is a
 * fake. The service's answer is the run; a service that refuses is the
 * runner's fault, never the proposer's; intake's budget aborts the remote run.
 */

import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { loadDeskConfig } from "../../src/desk/config.js";
import type { IntakePorts } from "../../src/desk/intake.js";
import { ErrorResponseSchema } from "../../src/desk/protocol.js";
import { HttpRunner } from "../../src/desk/runner/http-runner.js";
import { createRunnerServer } from "../../src/runner-service/server.js";
import { DeskHttp, JOIN } from "../http/helpers.js";
import { FakeChecks, FakeGit, FakeRunner, proposal } from "../desk/intake-fakes.js";
import { SECRET } from "./fixtures.js";

let remote: FakeRunner;
let service: Server;
let desk: DeskHttp;
let ports: IntakePorts;
let proposer: string;

async function deskWith(secret: string): Promise<void> {
  const url = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
  const config = loadDeskConfig("desk.config.json");
  ports = { config, git: new FakeGit(), runner: new HttpRunner({ url, secret }), checks: new FakeChecks() };
  desk = await new DeskHttp(undefined, { ...JOIN }, undefined, undefined, undefined, ports).listen();
  proposer = desk.tokens.mint("proposer", "intake-bot");
}

beforeEach(async () => {
  remote = new FakeRunner();
  service = createRunnerServer({ runner: remote, secret: SECRET });
  await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
});

afterEach(async () => {
  await desk.close();
  service.closeAllConnections();
  await new Promise((resolve) => service.close(resolve));
});

const propose = () => desk.call("POST", "/desk/v1/units", { token: proposer, body: proposal(), agent: false });

describe("desk → HttpRunner → relevo-runner", () => {
  it("a proposal whose red test fails 3/3 on the service is stored proposed", async () => {
    await deskWith(SECRET);
    const answer = await propose();
    expect(answer.status).toBe(201);
    expect(remote.requests).toHaveLength(3);
    expect(remote.requests[0]?.argv.at(-1)).toMatch(/lease expires without a beat/);
  });

  it("a desk with the wrong secret gets no run: the proposal is refused as the runner's error", async () => {
    await deskWith(`${SECRET}-wrong`);
    const answer = await propose();
    expect({ status: answer.status, reason: answer.body.reason }).toEqual({ status: 409, reason: "runner_error" });
    expect(ErrorResponseSchema.parse(answer.body).message).not.toContain(SECRET);
    expect(remote.requests).toHaveLength(0);
    expect(desk.store.units({}).units).toEqual([]);
  });

  it("a proposal while a cancelled run still holds the slot waits for it, then is told to retry: 503, never runner_error (RELE-58)", async () => {
    await deskWith(SECRET);
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    // Like DockerRunner's install, the held run does not end when it is cancelled.
    remote.hold = () => held;
    ports.budgetMs = 150;
    expect((await propose()).status).toBe(503);
    const retry = await propose();
    expect({ status: retry.status, retryAfter: retry.headers["retry-after"] }).toEqual({ status: 503, retryAfter: "60" });
    expect(remote.requests).toHaveLength(1);
    expect(desk.store.units({}).units).toEqual([]);
    release();
  });

  it("intake's budget aborts the run on the service", async () => {
    await deskWith(SECRET);
    const aborted = new Promise<void>((resolve) => {
      remote.hold = (request) => new Promise<void>((done) => {
        request.signal?.addEventListener("abort", () => {
          resolve();
          done();
        });
      });
    });
    ports.budgetMs = 100;
    const answer = await propose();
    expect(answer.status).toBe(503);
    await aborted;
    expect(remote.requests[0]?.signal?.aborted).toBe(true);
  });
});
