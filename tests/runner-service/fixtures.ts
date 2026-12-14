/** Shared by the runner service's tests (RELE-57). */

import { RED_PATH, UNIT_COMMIT } from "../desk/intake-fakes.js";

export const SECRET = "s3cret-runner-0123456789-abcdefghij";

export const REQUEST = {
  repo: "javiercervilla/relief",
  commit: UNIT_COMMIT,
  command: "vitest",
  argv: ["npx", "vitest", "run", RED_PATH],
};
