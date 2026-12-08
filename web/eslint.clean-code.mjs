// =============================================================================
// Clean Code limits preset (flat config), skill `code-anti-slop` (T-484).
// The 42 school Norm adapted to TypeScript, as in JavierCervilla/nasaspaceapps
// (CLAUDE.md "Clean Code", eslint.config.mjs). Every limit is an error.
//
// USE (in the project's flat config, whichever of eslint.config.{js,mjs,cjs,
// ts,mts,cts} it has, AFTER the anti-slop preset, so its warn-level cognitive
// complexity does not override the error here):
//   import antiSlop from "./eslint.anti-slop.mjs";
//   import cleanCode from "./eslint.clean-code.mjs";
//   export default [ ...yourConfig, ...antiSlop, ...cleanCode ];
//
// Copy `eslint-rules/` next to this file: the local rule is imported
// relatively. Needs the devDep eslint-plugin-sonarjs.
//
// Never disable a limit inline: this preset sets noInlineConfig for production
// files, so ESLint ignores every eslint-disable or rule comment there and
// reports it as a warning; the limit's error stays. Run lint with
// --max-warnings 0 so a stray directive fails too. If a limit forces something
// clearly worse, raise it with the person. An existing codebase adopts these
// limits with a dated pending-files list (see SKILL.md), which can only shrink.
// =============================================================================
import sonarjs from "eslint-plugin-sonarjs";
import maxFunctionsPerFile from "./eslint-rules/max-functions-per-file.mjs";

// Tests, configs and the vendored lint rules are exempt from the size
// limits: a describe block is long by nature and a test file holds many
// small cases. Only production code is held to the Norm.
const NOT_PRODUCTION = [
  "**/*.test.*",
  "**/*.spec.*",
  "**/tests/**",
  "**/test/**",
  "**/__tests__/**",
  "**/*.config.*",
  "**/*.setup.*",
  "**/eslint-rules/**",
];

const SKIP_BLANKS_AND_COMMENTS = { skipBlankLines: true, skipComments: true };

export default [
  {
    ignores: NOT_PRODUCTION,
    linterOptions: { noInlineConfig: true },
    plugins: {
      sonarjs,
      local: { rules: { "max-functions-per-file": maxFunctionsPerFile } },
    },
    rules: {
      "max-lines": ["error", { max: 200, ...SKIP_BLANKS_AND_COMMENTS }],
      "max-lines-per-function": [
        "error",
        { max: 25, ...SKIP_BLANKS_AND_COMMENTS },
      ],
      "max-len": [
        "error",
        {
          code: 80,
          comments: 80,
          ignoreUrls: true,
          ignoreStrings: true,
          ignoreTemplateLiterals: true,
          ignoreRegExpLiterals: true,
        },
      ],
      "max-params": ["error", 4],
      "local/max-functions-per-file": ["error", { max: 5 }],
      "sonarjs/cognitive-complexity": ["error", 15],
    },
  },
];
