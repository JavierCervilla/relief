/** Loads the JOIN.md the desk serves, with the sha256 an agent must echo back (design §3). */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import type { Join } from "./route-types.js";

export function loadJoin(path: string): Join {
  const bytes = readFileSync(path);
  return { text: bytes.toString("utf8"), sha256: createHash("sha256").update(bytes).digest("hex") };
}
