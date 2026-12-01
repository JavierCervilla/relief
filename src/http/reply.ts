/**
 * What a handler answers, and how it goes on the wire. Every JSON reply names the schema it must
 * match, and `send` checks it before writing: a reply that does not match is never sent, the caller
 * gets a 500 with a generic message instead (RELE-9).
 */

import type { ServerResponse } from "node:http";

import type { z } from "zod";

import { ERROR_STATUS, ErrorResponseSchema, type ErrorCodeSchema, type LeaseSchema } from "../desk/protocol.js";

type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export interface JsonReply {
  kind: "json";
  status: number;
  body: unknown;
  schema: z.ZodType;
  headers?: Record<string, string>;
}
export interface TextReply {
  kind: "text";
  status: 200;
  text: string;
  contentType: string;
  headers: Record<string, string>;
}
export type Reply = JsonReply | TextReply;

export function json(status: number, body: unknown, schema: z.ZodType): JsonReply {
  return { kind: "json", status, body, schema };
}

export interface ErrorExtras {
  retryAfterS?: number;
  lease?: z.infer<typeof LeaseSchema>;
}

/** An error of the contract, with the status `ERROR_STATUS` gives its code. */
export function failure(error: ErrorCode, message: string, extras: ErrorExtras = {}): JsonReply {
  const body: Record<string, unknown> = { error, message };
  const reply = json(ERROR_STATUS[error], body, ErrorResponseSchema);
  if (extras.lease !== undefined) body.lease = extras.lease;
  if (extras.retryAfterS !== undefined) {
    body.retry_after_s = extras.retryAfterS;
    reply.headers = { "Retry-After": String(extras.retryAfterS) };
  }
  return reply;
}

/**
 * The answer to anything that went wrong inside the desk. The contract has no code for it, so it
 * travels as `unavailable` (stop and come back) with status 500 and says nothing about the cause.
 */
export const INTERNAL_ERROR = JSON.stringify({ error: "unavailable", message: "internal error" });

function write(res: ServerResponse, status: number, contentType: string, payload: string, headers = {}): void {
  res.writeHead(status, {
    ...headers,
    "Content-Type": contentType,
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(payload);
}

export function sendInternalError(res: ServerResponse): void {
  write(res, 500, "application/json", INTERNAL_ERROR);
}

export function send(res: ServerResponse, reply: Reply): void {
  if (reply.kind === "text") {
    write(res, reply.status, reply.contentType, reply.text, reply.headers);
    return;
  }
  if (!reply.schema.safeParse(reply.body).success) {
    sendInternalError(res);
    return;
  }
  write(res, reply.status, "application/json", JSON.stringify(reply.body), reply.headers);
}
