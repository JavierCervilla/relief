/**
 * The command line of `relevo-client` (RELE-19), checked before anything is sent. The desk, the token,
 * the model and the harness come from the environment, as for `relevo-mcp`, never from an argument.
 */

import { parseArgs } from "node:util";

import { LeaseIdSchema, Sha256Hex } from "../desk/primitives.js";
import { NextRequestSchema, SubmitRequestSchema } from "../desk/protocol.js";

export const USAGE = [
  "usage: relevo-client wait --join-sha256 <sha> [--max-wait-s <s>] [--repo <owner/repo>] [--level <level>]",
  "                          [--kind <kind>] [--another] [--stop-file <path>]",
  "       relevo-client beat --join-sha256 <sha> --lease <lease_id> [--stop-file <path>] [--state-file <path>]",
  "       relevo-client submit --join-sha256 <sha> --lease <lease_id> --pr-url <url> --head-sha <sha>",
  "                            [--stop-file <path>]",
].join("\n");

/** One hour: long enough to sit out a cooldown, short enough that a forgotten wait ends by itself. */
const DEFAULT_MAX_WAIT_S = 3_600;

interface Common {
  joinSha256: string;
  stopFile: string | null;
}
export type Command =
  | ({ kind: "wait"; maxWaitS: number; body: Record<string, unknown> } & Common)
  | ({ kind: "beat"; leaseId: string; stateFile: string | null } & Common)
  | ({ kind: "submit"; leaseId: string; prUrl: string; headSha: string } & Common);

const OPTIONS = {
  "join-sha256": { type: "string" },
  "max-wait-s": { type: "string" },
  repo: { type: "string" },
  level: { type: "string" },
  kind: { type: "string" },
  another: { type: "boolean" },
  lease: { type: "string" },
  "stop-file": { type: "string" },
  "state-file": { type: "string" },
  "pr-url": { type: "string" },
  "head-sha": { type: "string" },
} as const;

type Values = ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>["values"];

export function parseCommand(argv: string[]): Command | { error: string } {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  const { values, positionals } = parsed;
  if (positionals.length !== 1) return { error: "name one command: submit, wait or beat" };
  const join = Sha256Hex.safeParse(values["join-sha256"]);
  if (!join.success) return { error: "--join-sha256 must be the sha256 desk_join showed" };
  const common = { joinSha256: join.data, stopFile: values["stop-file"] ?? null };
  if (positionals[0] === "wait") return waitCommand(values, common);
  if (positionals[0] === "beat") return beatCommand(values, common);
  if (positionals[0] === "submit") return submitCommand(values, common);
  return { error: "name one command: submit, wait or beat" };
}

function waitCommand(values: Values, common: Common): Command | { error: string } {
  if (values.lease !== undefined || values["state-file"] !== undefined) return { error: "--lease and --state-file are for beat" };
  if (values["pr-url"] !== undefined || values["head-sha"] !== undefined) return { error: "--pr-url and --head-sha are for submit" };
  const raw = values["max-wait-s"] ?? String(DEFAULT_MAX_WAIT_S);
  if (!/^\d{1,6}$/.test(raw)) return { error: "--max-wait-s must be whole seconds" };
  const fields = { repo: values.repo, level: values.level, kind: values.kind, another: values.another };
  const body = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  if (!NextRequestSchema.safeParse(body).success) return { error: "--repo, --level or --kind is not one the desk takes" };
  return { kind: "wait", maxWaitS: Number(raw), body, ...common };
}

function beatCommand(values: Values, common: Common): Command | { error: string } {
  if (values["pr-url"] !== undefined || values["head-sha"] !== undefined) return { error: "--pr-url and --head-sha are for submit" };
  const waitOnly = [values["max-wait-s"], values.repo, values.level, values.kind, values.another];
  if (waitOnly.some((v) => v !== undefined)) return { error: "--max-wait-s, --repo, --level, --kind and --another are for wait" };
  const lease = LeaseIdSchema.safeParse(values.lease);
  if (!lease.success) return { error: "--lease must be the lease id the desk gave (L-…)" };
  return { kind: "beat", leaseId: lease.data, stateFile: values["state-file"] ?? null, ...common };
}

function submitCommand(values: Values, common: Common): Command | { error: string } {
  const others = [values["max-wait-s"], values.repo, values.level, values.kind, values.another, values["state-file"]];
  if (others.some((v) => v !== undefined)) return { error: "submit takes --lease, --pr-url, --head-sha and --stop-file" };
  const request = SubmitRequestSchema.safeParse({ lease_id: values.lease, pr_url: values["pr-url"], head_sha: values["head-sha"] });
  if (!request.success) return { error: "--lease, --pr-url and --head-sha must be the lease id, the pull request URL and its full head sha" };
  const { lease_id, pr_url, head_sha } = request.data;
  return { kind: "submit", leaseId: lease_id, prUrl: pr_url, headSha: head_sha, ...common };
}
