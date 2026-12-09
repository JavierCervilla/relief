import preact from "@preact/preset-vite";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

// The desk serves `dist/` on its own origin with a CSP that allows no
// inline script and no `data:` font, so nothing is inlined: every asset
// is a file named after its content. The public page (RELE-43) is two
// more entries under `pages/`, static HTML with only a stylesheet: the
// desk serves them at `/` and `/es`.
const page = (name: string) => fileURLToPath(new URL(name, import.meta.url));

export default defineConfig({
  plugins: [preact()],
  build: {
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: {
        app: page("index.html"),
        home: page("pages/home.html"),
        homeEs: page("pages/home.es.html"),
      },
    },
  },
  server: { proxy: { "/desk/": "http://127.0.0.1:8787" } },
});
