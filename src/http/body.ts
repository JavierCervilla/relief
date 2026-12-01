/** Reads a request body as JSON, refusing anything over the desk's cap before it is buffered. */

import type { IncomingMessage } from "node:http";

import { KIB } from "../desk/primitives.js";

export const MAX_BODY_BYTES = 64 * KIB;
/** Fatal: a body that is not valid UTF-8 is refused, not repaired with U+FFFD. */
const UTF8 = new TextDecoder("utf-8", { fatal: true });

export type BodyResult = { ok: true; value: unknown } | { ok: false; why: "too_large" | "not_json" };

function declaredTooLarge(req: IncomingMessage): boolean {
  const declared = Number(req.headers["content-length"] ?? "0");
  return Number.isFinite(declared) && declared > MAX_BODY_BYTES;
}

function collect(req: IncomingMessage): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        req.removeAllListeners("data");
        req.pause();
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

export async function readJsonBody(req: IncomingMessage): Promise<BodyResult> {
  if (declaredTooLarge(req)) return { ok: false, why: "too_large" };
  const raw = await collect(req);
  if (raw === null) return { ok: false, why: "too_large" };
  try {
    return { ok: true, value: JSON.parse(UTF8.decode(raw)) as unknown };
  } catch {
    return { ok: false, why: "not_json" };
  }
}
