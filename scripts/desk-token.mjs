#!/usr/bin/env node
/**
 * Mints a bearer token for the desk API and prints it once; the store keeps only its sha256.
 * Runs the built code: `npm run build` first. See `src/http/token-cli.ts` for the options.
 */

import { runTokenCli } from "../dist/http/token-cli.js";

process.exitCode = runTokenCli(process.argv.slice(2), {
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
  env: process.env,
});
