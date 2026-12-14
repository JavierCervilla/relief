/**
 * What a handler answers, and how it goes on the wire. Every JSON reply names the schema it must
 * match, and `send` checks it before writing: a reply that does not match is never sent, the caller
 * gets a 500 with a generic message instead (RELE-9).
 */

import type { ServerResponse } from "node:http";

import type { z } from "zod";

import type { IntakeReason } from "../desk/intake-checks.js";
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
/** A `204`: no body, so no content type; `DELETE /desk/v1/session` sends its `Set-Cookie` here. */
export interface EmptyReply {
  kind: "empty";
  status: 204;
  headers: Record<string, string>;
}
export type Reply = JsonReply | TextReply | EmptyReply;

export function json(status: number, body: unknown, schema: z.ZodType): JsonReply {
  return { kind: "json", status, body, schema };
}

export interface ErrorExtras {
  retryAfterS?: number;
  lease?: z.infer<typeof LeaseSchema>;
  sub?: string;
  /** RELE-40: the unit's current hash, its latest decision, or its state. */
  approvalHash?: string;
  decisionId?: string;
  state?: string;
  /** RELE-52: why intake refused a proposal. */
  reason?: IntakeReason;
}

/** An error of the contract, with the status `ERROR_STATUS` gives its code. */
export function failure(error: ErrorCode, message: string, extras: ErrorExtras = {}): JsonReply {
  const body: Record<string, unknown> = { error, message };
  const reply = json(ERROR_STATUS[error], body, ErrorResponseSchema);
  if (extras.lease !== undefined) body.lease = extras.lease;
  if (extras.sub !== undefined) body.sub = extras.sub;
  if (extras.approvalHash !== undefined) body.approval_hash = extras.approvalHash;
  if (extras.decisionId !== undefined) body.decision_id = extras.decisionId;
  if (extras.state !== undefined) body.state = extras.state;
  if (extras.reason !== undefined) body.reason = extras.reason;
  if (extras.retryAfterS !== undefined) {
    body.retry_after_s = extras.retryAfterS;
    reply.headers = { "Retry-After": String(extras.retryAfterS) };
  }
  return reply;
}

/** The answer to anything that went wrong inside the desk: `500 internal_error`, and nothing about why. */
export const INTERNAL_ERROR = JSON.stringify({ error: "internal_error", message: "internal error" });

function write(res: ServerResponse, status: number, contentType: string | null, payload: string, headers = {}): void {
  const body = contentType === null ? {} : { "Content-Type": contentType, "Content-Length": Buffer.byteLength(payload) };
  res.writeHead(status, {
    ...headers,
    ...body,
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
  if (reply.kind === "empty") {
    write(res, reply.status, null, "", reply.headers);
    return;
  }
  if (!reply.schema.safeParse(reply.body).success) {
    sendInternalError(res);
    return;
  }
  write(res, reply.status, "application/json", JSON.stringify(reply.body), reply.headers);
}
