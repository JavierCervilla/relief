/**
 * The desk's routes the web calls (RELE-41), typed by the desk's own zod
 * schemas: none is copied here.
 */

import type { z } from "zod";

import {
  LoginClientResponseSchema,
  SessionResponseSchema,
} from "../../../src/desk/protocol.js";
import { InboxSchema } from "../../../src/desk/readings.js";
import { call, type Fetch, type Result } from "./call.js";

export type LoginClient = z.infer<typeof LoginClientResponseSchema>;
export type Session = z.infer<typeof SessionResponseSchema>;
export type Inbox = z.infer<typeof InboxSchema>;

const SESSION = "/desk/v1/session";

/** Where the web signs people in; 404 when this desk does not. */
export function getLoginClient(fetchFn: Fetch): Promise<Result<LoginClient>> {
  const req = { method: "GET", path: "/desk/v1/login" } as const;
  return call(fetchFn, req, LoginClientResponseSchema);
}

/** The session of the cookie; 401 when there is none, or it ended. */
export function getSession(fetchFn: Fetch): Promise<Result<Session>> {
  return call(fetchFn, { method: "GET", path: SESSION }, SessionResponseSchema);
}

/** Trades the issuer's access token for the session cookie. */
export function openSession(
  fetchFn: Fetch,
  accessToken: string,
): Promise<Result<Session>> {
  const req = { method: "POST", path: SESSION, bearer: accessToken } as const;
  return call(fetchFn, req, SessionResponseSchema);
}

export function endSession(fetchFn: Fetch): Promise<Result<undefined>> {
  return call(fetchFn, { method: "DELETE", path: SESSION }, null);
}

export function getInbox(fetchFn: Fetch): Promise<Result<Inbox>> {
  const req = { method: "GET", path: "/desk/v1/inbox" } as const;
  return call(fetchFn, req, InboxSchema);
}
