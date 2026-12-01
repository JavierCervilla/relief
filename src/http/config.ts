/**
 * The configuration of `relevo-desk`, from the environment. It listens on `RELEVO_HOST`, 127.0.0.1 by
 * default: the server speaks plain HTTP, so bearer tokens only leave the machine behind a TLS proxy
 * someone put there on purpose.
 */

export const DEFAULT_PORT = 8787;
export const DEFAULT_HOST = "127.0.0.1";

export interface DeskConfig {
  db: string;
  port: number;
  host: string;
  joinPath: string;
}

export type ConfigResult = { ok: true; config: DeskConfig } | { ok: false; error: string };

export function resolveConfig(env: Record<string, string | undefined>, defaultJoinPath: string): ConfigResult {
  const db = env.RELEVO_DB;
  if (db === undefined || db === "") return { ok: false, error: "RELEVO_DB must name the store file" };
  const port = Number(env.RELEVO_PORT ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    return { ok: false, error: "RELEVO_PORT must be a port number" };
  }
  const host = env.RELEVO_HOST ?? DEFAULT_HOST;
  return { ok: true, config: { db, port, host, joinPath: env.RELEVO_JOIN_PATH ?? defaultJoinPath } };
}
