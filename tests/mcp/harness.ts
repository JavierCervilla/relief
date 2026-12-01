/** An MCP client, in memory, talking to the desk tools of `createDeskServer`, backed by an in-process desk. */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import type { JudgeDeps } from "../../src/desk/judge/judge.js";
import { RATE_INTERVAL_MS } from "../../src/http/rate-limit.js";
import type { McpConfig } from "../../src/mcp/config.js";
import type { ClientOptions } from "../../src/mcp/tools.js";
import { createDeskServer } from "../../src/server.js";
import { DeskHttp } from "../http/helpers.js";

/** One request the MCP server sent to the desk. */
export interface Sent {
  method: string;
  path: string;
  headers: Headers;
}

export interface ToolOutput {
  text: string;
  isError: boolean;
}

export class McpHarness {
  private constructor(
    readonly desk: DeskHttp,
    readonly client: Client,
    readonly config: McpConfig,
    /** Every request the server sent, in order. */
    readonly sent: Sent[],
  ) {}

  /**
   * A desk (with `judge`, if given), an agent token for `handle`, and an MCP client whose server
   * fetches through `fetchImpl`.
   */
  static async start(
    handle = "bob",
    fetchImpl: typeof fetch = fetch,
    options: Partial<Omit<ClientOptions, "fetchImpl">> = {},
    judge?: JudgeDeps,
  ): Promise<McpHarness> {
    const desk = await DeskHttp.start(undefined, judge);
    const config = { deskUrl: desk.url, token: desk.agent(handle), model: "claude-opus-4", harness: "claude-code" };
    const sent: Sent[] = [];
    const recording: typeof fetch = (input, init) => {
      const url = new URL(String(input));
      sent.push({ method: init?.method ?? "GET", path: url.pathname, headers: new Headers(init?.headers) });
      return fetchImpl(input, init);
    };
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createDeskServer(config, { ...options, fetchImpl: recording }).connect(serverSide);
    const client = new Client({ name: "tools-test", version: "0" });
    await client.connect(clientSide);
    return new McpHarness(desk, client, config, sent);
  }

  /** Calls a tool, one rate-limit interval after the last request unless `burst`. */
  async call(name: string, args: Record<string, unknown> = {}, burst = false): Promise<ToolOutput> {
    if (!burst) this.desk.ms += RATE_INTERVAL_MS;
    const result = await this.client.callTool({ name, arguments: args });
    const content = result.content as Array<{ type: string; text?: string }>;
    return { text: content.map((c) => c.text ?? "").join("\n"), isError: result.isError === true };
  }

  async close(): Promise<void> {
    await this.client.close();
    await this.desk.close();
  }
}
