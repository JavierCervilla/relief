/**
 * `propose_unit` (RELE-52): one `POST /desk/v1/units` with the proposer's token, the desk's answer as
 * data checked against the contract. Like every tool, it sends nothing before `desk_join`.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { loadDeskConfig } from "../../src/desk/config.js";
import { RATE_INTERVAL_MS } from "../../src/http/rate-limit.js";
import { createDeskServer } from "../../src/server.js";
import { FakeChecks, FakeGit, FakeRunner, proposal, run } from "../desk/intake-fakes.js";
import { DeskHttp, JOIN } from "../http/helpers.js";

let desk: DeskHttp;
let runner: FakeRunner;
let client: Client;
const sent: string[] = [];

async function connect(token: string): Promise<Client> {
  const config = { deskUrl: desk.url, token, model: "claude-opus-4", harness: "claude-code" };
  const recording: typeof fetch = (input, init) => {
    sent.push(`${init?.method ?? "GET"} ${new URL(String(input)).pathname}`);
    return fetch(input, init);
  };
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createDeskServer(config, { fetchImpl: recording }).connect(serverSide);
  const c = new Client({ name: "propose-test", version: "0" });
  await c.connect(clientSide);
  return c;
}

async function call(name: string, args: Record<string, unknown> = {}) {
  desk.ms += RATE_INTERVAL_MS;
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as Array<{ text?: string }>).map((c) => c.text ?? "").join("\n");
  return { text, isError: result.isError === true };
}

beforeEach(async () => {
  sent.length = 0;
  runner = new FakeRunner();
  const ports = { config: loadDeskConfig("desk.config.json"), git: new FakeGit(), runner, checks: new FakeChecks() };
  desk = await new DeskHttp(undefined, { ...JOIN }, undefined, undefined, undefined, ports).listen();
  client = await connect(desk.tokens.mint("proposer", "intake-bot"));
});
afterEach(async () => {
  await client.close();
  await desk.close();
});

describe("propose_unit", () => {
  it("is one POST /desk/v1/units after desk_join, and shows the desk's 201", async () => {
    expect((await call("desk_join")).isError).toBe(false);
    const out = await call("propose_unit", proposal());
    expect(out.isError).toBe(false);
    expect(out.text).toContain("The desk answered HTTP 201 to POST /desk/v1/units.");
    expect(out.text).toContain('"id": "U-relief-0001"');
    expect(out.text).toContain('"state": "proposed"');
    expect(sent).toEqual(["GET /desk/v1/join", "POST /desk/v1/units"]);
    expect(desk.store.unit("U-relief-0001")?.state).toBe("proposed");
  });

  it("sends nothing before desk_join", async () => {
    const out = await call("propose_unit", proposal());
    expect(out).toMatchObject({ isError: true, text: expect.stringMatching(/call desk_join first/) });
    expect(sent).toEqual([]);
  });

  it("a refusal comes back as the desk's 409 with intake's reason", async () => {
    runner.results = [run("passed")];
    await call("desk_join");
    const out = await call("propose_unit", proposal());
    expect(out.isError).toBe(true);
    expect(out.text).toContain("HTTP 409");
    expect(out.text).toContain('"reason": "red_passes"');
  });

  it("its input is the contract's ProposalRequest, closed: an extra field never reaches the desk", async () => {
    await call("desk_join");
    const out = await call("propose_unit", { ...proposal(), approved_hash: "a".repeat(64) });
    expect(out.isError).toBe(true);
    expect(sent).toEqual(["GET /desk/v1/join"]);
  });

  it("with an agent token the desk answers 403, shown as is", async () => {
    await client.close();
    client = await connect(desk.agent("alice"));
    await call("desk_join");
    const out = await call("propose_unit", proposal());
    expect(out).toMatchObject({ isError: true, text: expect.stringContaining("forbidden_scope") });
  });
});
