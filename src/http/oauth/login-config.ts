/**
 * The person login settings of `relevo-desk` (RELE-38), from the environment. `RELEVO_OAUTH_ISSUER`,
 * `RELEVO_RESOURCE_URL` and `RELEVO_WEB_ORIGIN` go together or not at all: one without the others is
 * a half-configured login, and the desk refuses to start rather than guess which half was meant.
 */

import { HandleSchema } from "../../desk/primitives.js";
import { SUB_RE } from "./access-token.js";

export interface LoginConfig {
  issuer: string;
  /** The audience every access token must carry. */
  resource: string;
  /** The only origin a cookie-authenticated write may come from, as `URL.origin` writes it. */
  webOrigin: string;
  jwksUrl: string;
  /** `sub` to the handle the person signs with, lower case. */
  people: ReadonlyMap<string, string>;
  /** The web's public client id at the issuer (RELE-41); absent when the web does not sign people in. */
  clientId?: string;
}

export type LoginResult = { ok: true; login: LoginConfig | null } | { ok: false; error: string };

type Env = Record<string, string | undefined>;
type Setting = (raw: string | undefined) => string | undefined;

const LOGIN_TOGETHER =
  "RELEVO_OAUTH_ISSUER, RELEVO_RESOURCE_URL and RELEVO_WEB_ORIGIN go together or not at all, " +
  "and RELEVO_PEOPLE, RELEVO_OAUTH_JWKS_URL and RELEVO_OAUTH_CLIENT_ID need them";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * HTTPS, or plain HTTP to this machine only (tests and local development): keys and tokens fetched
 * or issued over plain HTTP elsewhere could be swapped on the way.
 */
function secureUrl(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const local = url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname);
  return url.protocol === "https:" || local ? url : null;
}

/**
 * `<sub>=<handle>,<sub>=<handle>`. A malformed entry or a repeated `sub` refuses the whole list: a
 * list read in part would let in, or keep out, someone the operator did not mean to.
 */
export function parsePeople(raw: string | undefined): ReadonlyMap<string, string> | string {
  const people = new Map<string, string>();
  if (raw === undefined) return people;
  for (const entry of raw.split(",")) {
    // The last one: a `sub` may carry `=` (base64 padding), a handle never does.
    const at = entry.lastIndexOf("=");
    const sub = entry.slice(0, at).trim();
    const handle = HandleSchema.safeParse(entry.slice(at + 1).trim());
    if (at === -1 || !SUB_RE.test(sub) || !handle.success) return `RELEVO_PEOPLE: "${entry.trim()}" is not <sub>=<handle>`;
    if (people.has(sub)) return `RELEVO_PEOPLE: ${sub} is listed twice`;
    people.set(sub, handle.data.toLowerCase());
  }
  return people;
}

function urls(issuer: string, resource: string, webOrigin: string, jwks: string | undefined) {
  const jwksUrl = jwks ?? `${issuer.replace(/\/+$/, "")}/oauth2/jwks`;
  const checked = { issuer: secureUrl(issuer), resource: secureUrl(resource), jwksUrl: secureUrl(jwksUrl) };
  const origin = secureUrl(webOrigin);
  for (const [name, url] of Object.entries(checked)) {
    if (url === null) return `the OAuth ${name} must be an https URL (http only for localhost)`;
  }
  if (origin === null || origin.href !== `${origin.origin}/`) {
    return "RELEVO_WEB_ORIGIN must be an https origin, with no path (http only for localhost)";
  }
  return { jwksUrl, webOrigin: origin.origin };
}

export function resolveLogin(env: Env, setting: Setting): LoginResult {
  const issuer = setting(env.RELEVO_OAUTH_ISSUER);
  const resource = setting(env.RELEVO_RESOURCE_URL);
  const webOrigin = setting(env.RELEVO_WEB_ORIGIN);
  const set = [issuer, resource, webOrigin].filter((v) => v !== undefined).length;
  const clientId = setting(env.RELEVO_OAUTH_CLIENT_ID)?.trim();
  const extras = setting(env.RELEVO_PEOPLE) ?? setting(env.RELEVO_OAUTH_JWKS_URL) ?? clientId;
  if (set === 0 && extras === undefined) return { ok: true, login: null };
  if (issuer === undefined || resource === undefined || webOrigin === undefined) {
    return { ok: false, error: LOGIN_TOGETHER };
  }
  const checked = urls(issuer, resource, webOrigin, setting(env.RELEVO_OAUTH_JWKS_URL));
  if (typeof checked === "string") return { ok: false, error: checked };
  // shortcut(until 2027-03-01 RELE-38): people list in an env var; restart to
  // change it; move to a table with a CLI when a desk has more than a few people
  const people = parsePeople(setting(env.RELEVO_PEOPLE));
  if (typeof people === "string") return { ok: false, error: people };
  const client = clientId === undefined ? {} : { clientId };
  return { ok: true, login: { issuer, resource, ...checked, people, ...client } };
}
