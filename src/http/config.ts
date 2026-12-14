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
  /**
   * The desk's GitHub credential (`RELEVO_GITHUB_TOKEN`, RELE-22), what `src/desk/github/` reads
   * pull requests, check runs and report artifacts with; null when it is not configured.
   */
  github: { token: string } | null;
}

/** GitHub's token alphabet (`ghp_`, `ghs_`, `github_pat_`…), so a pasted space or newline fails at boot. */
const GITHUB_TOKEN = /^\w{20,255}$/;
const GITHUB_TOKEN_ERROR = "RELEVO_GITHUB_TOKEN must be a GitHub token: 20 to 255 letters, digits or _";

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
  const token = setting(env.RELEVO_GITHUB_TOKEN);
  // The error never echoes the value: it is a secret.
  if (token !== undefined && !GITHUB_TOKEN.test(token)) return { ok: false, error: GITHUB_TOKEN_ERROR };
  const github = token === undefined ? null : { token };
  return { ok: true, config: { db, port, host, joinPath, login: login.login, github } };
}
