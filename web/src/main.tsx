import "@fontsource-variable/instrument-sans/wdth.css";
import "@fontsource-variable/martian-mono/wdth.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/shell.css";
import "./styles/layer.css";
import "./styles/palette.css";
import "./styles/sign-in.css";
import "./styles/inbox.css";
import "./styles/inbox-decide.css";
import "./styles/requests.css";
import "./styles/desk-tokens.css";

import { render } from "preact";

import { App } from "./app.js";
import { I18nProvider } from "./i18n/context.js";
import { applyTheme, storedTheme } from "./theme/theme.js";

applyTheme(document.documentElement, storedTheme(localStorage));
const root = document.getElementById("app");
if (root !== null) {
  render(
    <I18nProvider>
      <App />
    </I18nProvider>,
    root,
  );
}
