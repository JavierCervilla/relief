/**
 * The configuration of `relevo-mcp`, from the environment and from nowhere else: no tool argument
 * can name the desk, the token, the model or the harness. An error names the variable, never its
 * value, so a malformed token is not echoed back either.
 */

import { AgentLabelSchema, TokenFormatSchema } from "../desk/primitives.js";

export interface McpConfig {
  /** The desk's base URL, with no trailing slash. */
  deskUrl: string;
  token: string;
  model: string;
  harness: string;
}

export type McpConfigResult = { ok: true; config: McpConfig } | { ok: false; error: string };

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * https anywhere; plain http only to this machine, where `relevo-desk` listens by default: a bearer
 * token sent over http to another host travels in clear. No credentials, query or fragment.
 */
function deskUrl(raw: string | undefined): string | null {
  if (raw === undefined || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  const secure = url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname));
  if (!secure || url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

export function resolveMcpConfig(env: Record<string, string | undefined>): McpConfigResult {
  const url = deskUrl(env.RELEVO_DESK_URL);
  if (url === null) {
    return { ok: false, error: "RELEVO_DESK_URL must be an https URL, or http to this machine, with no credentials" };
  }
  if (!TokenFormatSchema.safeParse(env.RELEVO_TOKEN).success) {
    return { ok: false, error: "RELEVO_TOKEN must be a desk token (rlv_…) given to you by your owner" };
  }
  const model = AgentLabelSchema.safeParse(env.RELEVO_MODEL);
  if (!model.success) return { ok: false, error: "RELEVO_MODEL must be a model name such as claude-opus-4" };
  const harness = AgentLabelSchema.safeParse(env.RELEVO_HARNESS);
  if (!harness.success) return { ok: false, error: "RELEVO_HARNESS must be a harness name such as claude-code/2.1.0" };
  return { ok: true, config: { deskUrl: url, token: env.RELEVO_TOKEN as string, model: model.data, harness: harness.data } };
}
