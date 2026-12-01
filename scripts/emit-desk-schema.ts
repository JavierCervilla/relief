/**
 * Writes the generated JSON Schema of `relevo.desk/v1` to `docs/contracts/`.
 * Run after changing `src/desk/`: `npm run contract:emit`. The drift test fails until you do.
 */
import { writeFileSync } from "node:fs";

import { buildJsonSchema } from "../src/desk/json-schema.js";

export const SCHEMA_PATH = "docs/contracts/relevo.desk.v1.schema.json";

writeFileSync(SCHEMA_PATH, `${JSON.stringify(buildJsonSchema(), null, 2)}\n`);
console.log(`wrote ${SCHEMA_PATH}`);
