/**
 * The built web on the desk's own origin (RELE-41), so the session cookie and the CSRF rule of
 * RELE-38 hold without CORS. Only `GET` and `HEAD` of a path outside `/desk/` come here: a file of
 * the web's directory, or its `index.html` for a path with no extension (the web's own routes, so a
 * shared link opens). Nothing outside the directory and no dotfile is ever served, and every answer
 * carries a CSP with no inline script that lets the page reach only the desk and the login issuer.
 */

import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";

import { setting } from "./config.js";
import { failure, send, type JsonReply } from "./reply.js";

/** Where the built web is (`web/dist` by default). */
export interface WebAssets {
  dir: string;
}

const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
};

/** Vite names every built asset after its content: a new build is a new name, so it is cached for good. */
const IMMUTABLE = "public, max-age=31536000, immutable";

/**
 * The page's policy. `connect-src` names the issuer because the web trades its login code for a token
 * there (the PKCE public client of RELE-41); `issuer` is null when no public client is configured.
 */
export function webCsp(issuer: string | null): string {
  const connect = issuer === null ? "'self'" : `'self' ${new URL(issuer).origin}`;
  return (
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; " +
    `connect-src ${connect}; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`
  );
}

/** `RELEVO_WEB_DIR`, else `fallback`; null when that directory holds no built web. */
export function resolveWebDir(env: Record<string, string | undefined>, fallback: string): string | null {
  const dir = resolve(setting(env.RELEVO_WEB_DIR) ?? fallback);
  return existsSync(resolve(dir, "index.html")) ? dir : null;
}

/**
 * The file a decoded path names inside `dir`, or null when it would leave it or names a dotfile.
 * Refusing every segment that starts with a dot already refuses `..`; the containment check is a
 * second wall, which no request can reach on its own (so no mutation covers it).
 */
function inside(dir: string, pathname: string): string | null {
  if (pathname.split("/").some((segment) => segment.startsWith("."))) return null;
  const file = resolve(dir, `.${pathname}`);
  return file === dir || file.startsWith(`${dir}${sep}`) ? file : null;
}

async function isFile(file: string): Promise<boolean> {
  return stat(file).then((s) => s.isFile(), () => false);
}

/** The headers of every answer on a web path, a page or a refusal: `issuer` feeds the CSP. */
function pageHeaders(issuer: string | null): Record<string, string> {
  return { "Content-Security-Policy": webCsp(issuer), "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
}

/** The file to answer `request` with, or the refusal. */
async function locate(request: { method: string; pathname: string }, web: WebAssets): Promise<string | JsonReply> {
  const absent = failure("not_found", "no such file");
  if (request.method !== "GET" && request.method !== "HEAD") return absent;
  let decoded: string;
  try {
    decoded = decodeURIComponent(request.pathname);
  } catch {
    return failure("bad_request", "malformed request target");
  }
  const named = inside(web.dir, decoded);
  if (named === null) return absent;
  const found = await isFile(named);
  if (!found && extname(named) !== "") return absent;
  return found ? named : resolve(web.dir, "index.html");
}

/** Answers a web path; `issuer` feeds the CSP, which every answer carries, refusals included. */
export async function serveWeb(res: ServerResponse, request: { method: string; pathname: string }, web: WebAssets, issuer: string | null) {
  const file = await locate(request, web);
  if (typeof file !== "string") return send(res, { ...file, headers: { ...file.headers, ...pageHeaders(issuer) } });
  const body = await readFile(file);
  res.writeHead(200, {
    "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
    "Content-Length": body.length,
    "Cache-Control": file.includes(`${sep}assets${sep}`) ? IMMUTABLE : "no-cache",
    ...pageHeaders(issuer),
  });
  res.end(request.method === "HEAD" ? undefined : body);
}
