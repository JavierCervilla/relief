// ESLint of the web (RELE-41): the repo's anti-slop preset with its ratchet
// raised, as at the root, plus the Clean Code limits of `code-anti-slop`
// (vendored next to this file with `eslint-rules/`), on from the first
// commit. JSX is parsed by typescript-eslint; `dangerouslySetInnerHTML` is
// banned, so untrusted text can only ever be rendered as text.

import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

import antiSlop from "../eslint.anti-slop.mjs";
import cleanCode from "./eslint.clean-code.mjs";

export default [
  { ignores: ["dist/**", "node_modules/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        ecmaVersion: "latest",
        sourceType: "module",
        ecmaFeatures: { jsx: true },
      },
      globals: globals.browser,
    },
  },
  ...antiSlop,
  {
    rules: {
      "sonarjs/no-identical-functions": "error",
      "sonarjs/no-duplicate-string": ["error", { threshold: 5 }],
      "import/no-cycle": ["error", { maxDepth: 6 }],
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: "Render text as text: no raw HTML in the web.",
        },
      ],
    },
  },
  ...cleanCode,
  {
    files: ["**/*.test.ts", "**/*.config.*"],
    rules: {
      "no-console": "off",
      "sonarjs/no-duplicate-string": "off",
    },
  },
];
