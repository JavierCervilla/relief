#!/usr/bin/env node
/**
 * `relevo-client` (RELE-19): the waits and beats an agent cannot do with one tool call. `wait` leases
 * a unit, waiting as long as the desk says; `beat` keeps a lease alive in the background until the
 * desk or the owner says stop; `submit` submits a head and survives the desk's `500` (U-relief-0031). Configuration comes from the environment only, as for `relevo-mcp`.
 * It prints one JSON line with the outcome: the desk's own fields, never text someone wrote.
 * Exit 0 with an outcome, 2 when the command line or the environment is wrong.
 */

import { existsSync, renameSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

import { resolveMcpConfig } from "../mcp/config.js";
import { DeskClient } from "../mcp/desk-client.js";
import { parseCommand, USAGE, type Command } from "./args.js";
import { keepBeating, waitForLease, type BeatState, type LoopDeps, type Outcome } from "./loop.js";
import { submitUnit } from "./submit.js";

function fail(message: string): never {
  process.stderr.write(`relevo-client: ${message}\n${USAGE}\n`);
  process.exit(2);
}

/** Each beat, for the agent to read while this runs in the background. Written whole, then renamed. */
function stateWriter(path: string | null, leaseId: string): ((beat: BeatState) => void) | undefined {
  if (path === null) return undefined;
  return (beat) => {
    writeFileSync(`${path}.tmp`, `${JSON.stringify({ lease_id: leaseId, ...beat })}\n`);
    renameSync(`${path}.tmp`, path);
  };
}

async function run(command: Command, deps: LoopDeps): Promise<Outcome> {
  if (command.kind === "wait") return waitForLease(deps, command);
  if (command.kind === "submit") return submitUnit(deps, command);
  return keepBeating(deps, command, stateWriter(command.stateFile, command.leaseId));
}

const command = parseCommand(process.argv.slice(2));
if ("error" in command) fail(command.error);
const config = resolveMcpConfig(process.env);
if (!config.ok) fail(config.error);
const stopFile = command.stopFile;
const deps: LoopDeps = {
  desk: new DeskClient(config.config),
  sleep: (seconds) => delay(seconds * 1000),
  stopRequested: () => stopFile !== null && existsSync(stopFile),
  newKey: () => crypto.randomUUID(),
};
process.stdout.write(`${JSON.stringify(await run(command, deps))}\n`);
