/**
 * The configuration of `relevo-desk`, from the environment. It listens on `RELEVO_HOST`, 127.0.0.1 by
 * default: the server speaks plain HTTP, so bearer tokens only leave the machine behind a TLS proxy
 * someone put there on purpose.
 */

import { resolveLogin, type LoginConfig } from "./oauth/login-config.js";

export const DEFAULT_PORT = 8787;
export const DEFAULT_HOST = "127.0.0.1";

export interface DeskConfig {
  db: string;
  port: number;
  host: string;
  joinPath: string;
  /** Person login (RELE-38); null when it is not configured, and the session routes answer 404. */
  login: LoginConfig | null;
}

/**
 * An empty or blank variable is an unset one: `docker compose` interpolates "" for a variable it does
 * not have, and an empty RELEVO_HOST would make Node listen on every interface (RELE-34).
 */
export function setting(raw: string | undefined): string | undefined {
  return raw === undefined || raw.trim() === "" ? undefined : raw;
}

export type ConfigResult = { ok: true; config: DeskConfig } | { ok: false; error: string };

export function resolveConfig(env: Record<string, string | undefined>, defaultJoinPath: string): ConfigResult {
  const db = setting(env.RELEVO_DB);
  if (db === undefined) return { ok: false, error: "RELEVO_DB must name the store file" };
  const port = Number(setting(env.RELEVO_PORT) ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    return { ok: false, error: "RELEVO_PORT must be a port number" };
  }
  const host = setting(env.RELEVO_HOST) ?? DEFAULT_HOST;
  const login = resolveLogin(env, setting);
  if (!login.ok) return login;
  const joinPath = setting(env.RELEVO_JOIN_PATH) ?? defaultJoinPath;
  return { ok: true, config: { db, port, host, joinPath, login: login.login } };
}
