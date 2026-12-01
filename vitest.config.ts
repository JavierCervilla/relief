import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // The desk store's lease rules depend on time and the tests move an injected
    // clock by hand, so the cases of a file never run concurrently.
    sequence: { concurrent: false },
  },
});
