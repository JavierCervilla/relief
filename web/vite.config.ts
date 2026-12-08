import preact from "@preact/preset-vite";
import { defineConfig } from "vite";

// The desk serves `dist/` on its own origin with a CSP that allows no
// inline script and no `data:` font, so nothing is inlined: every asset
// is a file named after its content.
export default defineConfig({
  plugins: [preact()],
  build: { assetsInlineLimit: 0, modulePreload: { polyfill: false } },
  server: { proxy: { "/desk/": "http://127.0.0.1:8787" } },
});
