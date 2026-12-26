// The screens of Relevo's living canvas (living-canvas skill, RELE-42): «Sign in» in every state a person
// meets and the desk's shell with each section, in English and Spanish, at 1440 and at 390, where a phone
// has its own shape: a tab bar, the list first and what is open pushed over it. Dark, as Relevo opens, and
// the Inbox in light too.
//
// Test data only: importing this module starts `scripts/demo-desk.mjs` (the BUILT desk and web on a
// throwaway store with sample units, and a stand-in issuer that signs nobody in) and stops it when the
// capture exits. Build both first: `npm run build && npm --prefix web run build`. The shell's screens use
// the session the demo desk opens for its sample person; the states the demo desk cannot reach on its
// own (no web login, no connection, the sign-out the desk refuses, a sign-in in flight) are `page.route`
// mocks, as the adversarial journeys do. `LIVING_CANVAS_DESK_PORT` moves it (default 8797; the issuer
// takes the next port).

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.LIVING_CANVAS_DESK_PORT ?? 8797);
const BASE = `http://localhost:${PORT}`;

/** Starts the demo desk; resolves to its session cookie once it listens. */
function startDemoDesk() {
  const desk = spawn(process.execPath, [join(ROOT, "scripts/demo-desk.mjs"), `--port=${PORT}`], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  process.on("exit", () => desk.kill());
  return new Promise((done, fail) => {
    let out = "";
    desk.once("exit", (code) => fail(new Error(`demo desk exited (${code}); built with npm run build?`)));
    desk.stdout.on("data", (chunk) => {
      out += chunk;
      const file = /session cookie in (\S+)/.exec(out)?.[1];
      if (file && /demo desk on /.test(out)) done(readFileSync(file, "utf8").trim());
    });
  });
}

const SESSION = await startDemoDesk();
const FONTS = [
  "https://cdn.jsdelivr.net/npm/@fontsource-variable/instrument-sans@5.3.0/wdth.css",
  "https://cdn.jsdelivr.net/npm/@fontsource-variable/martian-mono@5.3.0/wdth.css",
];

const TEXT = {
  en: { go: "Continue with email", signOut: "Sign out", lang: "EN" },
  es: { go: "Seguir con el correo", signOut: "Salir", lang: "ES" },
};

/** The language and the appearance the web reads from the browser's storage, set before it loads. */
async function useLang(page, lang, theme = "dark") {
  await page.addInitScript(([l, t]) => {
    localStorage.setItem("relevo.lang", l);
    localStorage.setItem("relevo.theme", t);
  }, [lang, theme]);
}

// Every shell board signs in as the one sample person, and the desk gives a person a burst of 30 requests,
// then one a second (SESSION_BURST, src/http/rate-limit.ts). A shell board spends about two (session and
// inbox), so opening them back to back drained the burst and what opened the shell next got a 429 (RELE-42
// round 4, H9). A fixed pause before each one lets the real bucket refill, whatever the machine's speed.
// RELE-44: an Inbox board spends about four (session, inbox, units, unit) and its outcomes a few more, so the
// pause grew to 3 s. RELE-71: every shell load also reads the open feature requests for the «Requests»
// counter, one more request per board, so the pause grew to 4 s.
// RELE-90: with two more «Tokens» boards, all of them average 4.4 requests, so the pause grew to 4.5 s.
const SHELL_PAUSE_MS = 4500;

async function signedIn(page, context, lang, theme) {
  await new Promise((done) => setTimeout(done, SHELL_PAUSE_MS));
  await useLang(page, lang, theme);
  await context.addCookies([
    { name: "__Host-relevo_session", value: SESSION, url: "https://localhost", secure: true, httpOnly: true, sameSite: "Lax" },
  ]);
}

/** The shell is ready once the desk's inbox filled the counts: the sidebar's, or the phone's tab bar's. */
const shellReady = (page) => page.locator(".nav-item .count, .tab .count").first().waitFor();

/** A phone's window. A sheet is fixed to its foot, so its board keeps the window's height. */
const PHONE_HEIGHT = 844;
const sheetOn = (width) => (width === 390 ? { fit: "window", viewportHeight: PHONE_HEIGHT } : {});

const SIGN_IN = {
  start: { title: "inicial", path: "/sign-in", ready: (page, lang) => page.getByRole("button", { name: TEXT[lang].go }).waitFor() },
  expired: {
    title: "sesión caducada",
    path: "/sign-in?expired=1&next=%2Freview",
    ready: (page) => page.locator(".signin__notice").waitFor(),
  },
  failed: {
    title: "el acceso no terminó",
    // The issuer sends the person back with ?error= when they cancel there (web/src/auth/sign-in-state.ts).
    path: "/sign-in?error=access_denied&state=x",
    ready: (page) => page.locator(".signin__error").waitFor(),
  },
  unavailable: {
    title: "el desk no tiene login web",
    path: "/sign-in",
    setup: (page) => page.route("**/desk/v1/login", (route) => route.fulfill({ status: 404, contentType: "application/json", body: '{"error":"not_found"}' })),
    ready: async (page, lang) => {
      await page.getByRole("button", { name: TEXT[lang].go }).click();
      await page.locator(".signin__card [role=status]").waitFor();
    },
  },
  offline: {
    title: "sin conexión, con «Reintentar»",
    path: "/sign-in",
    setup: (page) => page.route("**/desk/v1/login", (route) => route.abort("internetdisconnected")),
    ready: async (page, lang) => {
      await page.getByRole("button", { name: TEXT[lang].go }).click();
      await page.locator(".signin__card .btn--primary").waitFor();
      await page.locator(".signin__card [role=status]").waitFor();
    },
  },
  checkEmail: {
    title: "mira tu email (volviste sin terminar)",
    path: "/sign-in",
    ready: async (page, lang) => {
      await page.getByRole("button", { name: TEXT[lang].go }).click();
      await page.waitForURL(/127\.0\.0\.1/);
      await page.goto(`${BASE}/sign-in`);
      await page.locator(".signin__sent").waitFor();
    },
  },
  finishing: {
    title: "entrando",
    path: "/sign-in",
    // The desk never answers the session request, so the card stays on «Signing you in…».
    setup: (page) => page.route("**/desk/v1/session", (route) => (route.request().method() === "POST" ? undefined : route.continue())),
    ready: async (page, lang) => {
      await page.getByRole("button", { name: TEXT[lang].go }).click();
      await page.waitForURL(/127\.0\.0\.1/);
      await page.getByRole("link").click();
      await page.waitForURL(/\/sign-in\?code=/);
      await page.locator(".signin__card [role=status]").waitFor();
    },
  },
  notOnDesk: {
    title: "no estás en este desk",
    path: "/sign-in",
    ready: async (page, lang) => {
      await page.getByRole("button", { name: TEXT[lang].go }).click();
      await page.waitForURL(/127\.0\.0\.1/);
      await page.getByRole("link").click();
      await page.locator(".signin__sub").waitFor();
    },
  },
};

const SECTIONS = {
  Inbox: { path: "/inbox", title: "Inbox, revisando la unidad más antigua" },
  Revision: { path: "/review", title: "Needs review" },
  Disputas: { path: "/disputes", title: "Disputes" },
  Registro: { path: "/ledger", title: "Ledger" },
  Cuenta: { path: "/account", title: "Cuenta: apariencia, idioma y salir" },
};

const SIGN_OUT_REFUSED = (route) =>
  route.request().method() === "DELETE"
    ? route.fulfill({ status: 503, contentType: "application/json", body: '{"error":"unavailable","reason":"the desk is busy"}' })
    : route.continue();

function signInScreen(key, lang, width = 1440) {
  const state = SIGN_IN[key];
  const phone = width === 390 ? "-movil" : "";
  return {
    id: `Entrar-${key}-${lang}${phone}`,
    page: width === 390 ? "phone" : "signin",
    title: `«Sign in» · ${state.title} · ${TEXT[lang].lang}${phone ? " · 390" : ""}`,
    url: `${BASE}${state.path}`,
    width,
    colorScheme: "dark",
    locale: lang === "es" ? "es-ES" : "en-US",
    setup: async (page) => {
      await useLang(page, lang);
      if (state.setup) await state.setup(page);
    },
    ready: (page) => state.ready(page, lang),
  };
}

function shellScreen(id, path, title, lang, { width = 1440, setup, ready, counts = true, theme = "dark", ...window } = {}) {
  const phone = width === 390 ? "-movil" : "";
  return {
    id: `${id}-${lang}${phone}`,
    page: width === 390 ? "phone" : "desk",
    title: `${title} · ${TEXT[lang].lang}${phone ? " · 390" : ""}`,
    url: `${BASE}${path}`,
    width,
    colorScheme: theme,
    ...(width === 390 ? { viewportHeight: PHONE_HEIGHT } : {}),
    ...window,
    locale: lang === "es" ? "es-ES" : "en-US",
    setup: async (page, context) => {
      await signedIn(page, context, lang, theme);
      if (setup) await setup(page);
    },
    ready: async (page) => {
      // Without its link to the desk the shell has no counters to wait for.
      if (counts) await shellReady(page);
      if (ready) await ready(page);
    },
  };
}

// The open palette keeps its field focused; a board cannot show focus (the skill's verify counts
// it as a difference), so the field is blurred once open: the board lacks only its focus line.
const openPalette = async (page) => {
  await page.keyboard.press("Control+K");
  await page.locator("dialog.palette[open]").waitFor();
  await page.locator(".palette__input").blur();
};

const signOutRefused = (lang) => async (page) => {
  await page.getByRole("button", { name: TEXT[lang].signOut, exact: true }).click();
  await page.locator(".session__error").waitFor();
  // A board has no pointer over it.
  await page.mouse.move(720, 450);
  await page.evaluate(() => globalThis.document.activeElement?.blur());
};

/** The public page (RELE-43): static, one file per language, `/` and `/es`. */
function publicScreen(lang, width = 1440) {
  const phone = width === 390 ? "-movil" : "";
  return {
    id: `Publica-${lang}${phone}`,
    page: "public",
    title: `Página pública · ${TEXT[lang].lang}${phone ? " · 390" : ""}`,
    url: `${BASE}${lang === "es" ? "/es" : "/"}`,
    width,
    colorScheme: "dark",
    locale: lang === "es" ? "es-ES" : "en-US",
    ready: (page) => page.locator("h1").waitFor(),
  };
}

// The Inbox (RELE-44). Every outcome of a decision is a `page.route` mock: a board never publishes or rejects in
// the demo desk, so every board sees the same three proposals.
const UNIT = "U-relief-0012";
/** The demo desk's proposed chore (RELE-82). */
const CHORE = "U-relief-0042";
const json = (status, body) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const REVIEW_READY = (page) => page.locator(".panel:not(.is-loading) .review").waitFor();
// Hold and slide both decide when Enter is held (web/src/inbox/hold-keys.ts): one path for every width.
const APPROVE = { en: /^(Hold|Slide) to approve /, es: /^(Mantén|Desliza) para aprobar / };
const holdEnter = async (page, lang) => {
  await page.getByRole("button", { name: APPROVE[lang] }).first().focus();
  await page.keyboard.down("Enter");
  await page.waitForTimeout(1300);
  await page.keyboard.up("Enter");
  // A board cannot show focus (see openPalette): the control is blurred once it decided.
  await page.evaluate(() => globalThis.document.activeElement?.blur());
};

/** The first read of the unit is an older version; publishing it answers 409 stale_hash. */
async function staleUnit(page) {
  let first = true;
  await page.route(`**/desk/v1/units/${UNIT}`, async (route) => {
    if (!first) return route.continue();
    first = false;
    const unit = await (await route.fetch()).json();
    unit.acceptance.diff_budget_lines = 80;
    unit.approval_hash = "0".repeat(64);
    return route.fulfill(json(200, unit));
  });
  await page.route("**/publish", (route) => route.fulfill(json(409, { error: "stale_hash", message: "x", approval_hash: "4".repeat(64) })));
}

const publishAnswers = (status, body) => (page) => page.route("**/publish", (route) => route.fulfill(json(status, body)));

function inboxScreens(lang, width = 1440) {
  const decideWith = (page) => holdEnter(page, lang);
  const at = `/inbox/${UNIT}`;
  const boards = [
    shellScreen("Inbox-rechazar", at, "Inbox · rechazar con motivo", lang, {
      width,
      ...sheetOn(width),
      ready: async (page) => {
        await REVIEW_READY(page);
        await page.locator(".action-bar .btn--reject").click();
        await page.locator("[role=dialog] input[type=radio]").first().check();
        await page.locator("[role=dialog] textarea").fill(lang === "es" ? "La aserción comprueba el texto del error, no el rechazo." : "The failing assertion checks the error text, not the refusal.");
        await page.locator("[role=dialog] textarea").blur();
      },
    }),
    shellScreen("Inbox-cambio", at, "Inbox · la unidad cambió (stale_hash)", lang, {
      width,
      setup: staleUnit,
      ready: async (page) => {
        await REVIEW_READY(page);
        await decideWith(page);
        await page.locator(".band--changed").waitFor();
        await page.locator(".changes").waitFor();
      },
    }),
    shellScreen("Inbox-ya-decidida", at, "Inbox · ya decidida", lang, {
      width,
      setup: publishAnswers(409, { error: "already_decided", message: "x", decision_id: `D-${"a".repeat(32)}` }),
      ready: async (page) => {
        await REVIEW_READY(page);
        await decideWith(page);
        await page.locator(".band--notice").waitFor();
      },
    }),
    // RELE-82: a chore has no failure; the reading column shows the criteria the person checks in the diff.
    shellScreen("Inbox-chore", `/inbox/${CHORE}`, "Inbox · unidad chore, con sus criterios", lang, { width, ready: REVIEW_READY }),
    shellScreen("Inbox-error", "/inbox", "Inbox · el desk no responde", lang, {
      width,
      setup: (page) => page.route("**/desk/v1/units?state=proposed*", (route) => route.fulfill(json(503, { error: "unavailable", message: "x" }))),
      ready: (page) => page.locator(".band--error").waitFor(),
    }),
    shellScreen("Inbox-vacio", "/inbox", "Inbox · nada por aprobar", lang, {
      width,
      setup: (page) => page.route("**/desk/v1/units?state=proposed*", (route) => route.fulfill(json(200, { units: [], next_cursor: null }))),
      ready: (page) => page.locator(".empty").waitFor(),
    }),
  ];
  const open = shellScreen("Inbox-unidad", at, "Inbox · la unidad abierta", lang, { width, ready: REVIEW_READY });
  return width === 390 ? [open, ...boards.filter((b) => /rechazar|cambio/.test(b.id))] : boards;
}

// «Requests» (RELE-71). The demo desk seeds five sample requests from fictional agents; a mark is never sent.
const REQUEST_READY = (page) => page.locator(".panel .review").waitFor();
const REQUESTS = { en: { accept: "Accept", accepted: /^Accepted · / }, es: { accept: "Aceptar", accepted: /^Aceptadas · / } };

/** On a phone the list comes first: the oldest open request is opened from it. */
const openRequest = async (page, width) => {
  if (width === 390) await page.getByRole("option").first().click();
  await REQUEST_READY(page);
};

function requestScreens(lang, width = 1440) {
  const phone = width === 390;
  const boards = [
    shellScreen("Peticiones", "/requests", phone ? "Peticiones · lista" : "Peticiones · abierta", lang, {
      width,
      ready: phone ? (page) => page.getByRole("option").first().waitFor() : REQUEST_READY,
    }),
    ...(phone ? [shellScreen("Peticiones-abierta", "/requests", "Peticiones · abierta", lang, { width, ready: (page) => openRequest(page, width) })] : []),
    shellScreen("Peticiones-marcar", "/requests", "Peticiones · marcar con motivo", lang, {
      width,
      ...sheetOn(width),
      ready: async (page) => {
        await openRequest(page, width);
        await page.locator(".action-bar button").filter({ hasText: REQUESTS[lang].accept }).first().click();
        await page.locator("[role=dialog] textarea").fill(lang === "es" ? "Tiene sentido: el código del juez ya existe, solo falta exponerlo al token agent." : "It makes sense: the judge's reason code exists, it only needs exposing to the agent token.");
        await page.locator("[role=dialog] textarea").blur();
      },
    }),
    shellScreen("Peticiones-marcada", "/requests", "Peticiones · ya marcada", lang, {
      width,
      ready: async (page) => {
        await REQUEST_READY(page);
        await page.getByRole("button", { name: REQUESTS[lang].accepted }).click();
        await page.locator(".panel .review .part").first().waitFor();
      },
    }),
    shellScreen("Peticiones-vacio", "/requests", "Peticiones · ninguna", lang, {
      width,
      setup: (page) => page.route("**/desk/v1/feature-requests*", (route) => route.fulfill(json(200, { feature_requests: [] }))),
      ready: (page) => page.locator(".empty").waitFor(),
    }),
  ];
  return phone ? boards.filter((b) => !/marcada|vacio/.test(b.id)) : boards;
}

// «Tokens» (RELE-85). The demo desk mints no token: the list and a mint's answer are page.route mocks with
// fictional rows and a token that is not one, so no board shows or sends a real credential.
const TOKEN_ROWS = [
  { hash_prefix: "a41f09c2", scope: "agent", handle: "relief-worker-0", created_at: "2026-12-03T10:12:00.000Z" },
  { hash_prefix: "7be2d051", scope: "adversary", handle: "breaker-2", created_at: "2026-12-09T18:40:00.000Z" },
  { hash_prefix: "c09e33aa", scope: "proposer", handle: "planner-1", created_at: "2026-12-12T08:05:00.000Z" },
  { hash_prefix: "e5d2710f", scope: "reader", handle: null, created_at: "2026-12-15T21:30:00.000Z" },
];
const MINTED = {
  token: `rlv_${"EXAMPLEexample".repeat(4).slice(0, 43)}`,
  listing: { hash_prefix: "3f8a91d4", scope: "agent", handle: "relief-worker-1", created_at: "2026-12-19T13:30:00.000Z" },
};
/** As the desk does, the list holds the minted token from its answer on: a mint reads it again (RELE-87). */
const tokensDesk = (rows, { endsAfterMint = false } = {}) => (page) => {
  let live = rows;
  return page.route("**/desk/v1/tokens", (route) => {
    const ended = endsAfterMint && live !== rows;
    if (ended) return route.fulfill(json(401, { error: "unauthorized", message: "no session" }));
    if (route.request().method() !== "POST") return route.fulfill(json(200, { tokens: live }));
    live = [...rows, MINTED.listing];
    return route.fulfill(json(201, MINTED));
  });
};
const TOKENS_READY = (page) => page.locator(".tokens__table, .tokens .empty").first().waitFor();
const TOKENS = { en: { mint: "Mint token", revoke: "Revoke" }, es: { mint: "Emitir token", revoke: "Revocar" } };

async function mintOne(page, lang) {
  await TOKENS_READY(page);
  await page.locator(".tokens__handle input").fill("relief-worker-1");
  await page.getByRole("button", { name: TOKENS[lang].mint }).click();
  await page.locator(".tokens__minted").waitFor();
  await page.evaluate(() => globalThis.document.activeElement?.blur());
}

function tokenScreens(lang, width = 1440) {
  const boards = [
    shellScreen("Tokens", "/tokens", "Tokens · lista y emitir", lang, { width, setup: tokensDesk(TOKEN_ROWS), ready: TOKENS_READY }),
    shellScreen("Tokens-emitido", "/tokens", "Tokens · recién emitido, se ve una vez", lang, {
      width,
      setup: tokensDesk(TOKEN_ROWS),
      ready: (page) => mintOne(page, lang),
    }),
    // The session ended right after the mint (RELE-90): the token stays until the person saved it.
    shellScreen("Tokens-sesion-terminada", "/tokens", "Tokens · la sesión terminó con un token sin guardar", lang, {
      width,
      setup: tokensDesk(TOKEN_ROWS, { endsAfterMint: true }),
      ready: async (page) => {
        await mintOne(page, lang);
        await page.locator(".band--error").waitFor();
      },
    }),
    shellScreen("Tokens-revocar", "/tokens", "Tokens · revocar", lang, {
      width,
      setup: tokensDesk(TOKEN_ROWS),
      ready: async (page) => {
        await TOKENS_READY(page);
        await page.getByRole("button", { name: TOKENS[lang].revoke }).nth(1).click();
        await page.locator("[role=dialog]").waitFor();
      },
    }),
    shellScreen("Tokens-vacio", "/tokens", "Tokens · ninguno", lang, { width, setup: tokensDesk([]), ready: TOKENS_READY }),
  ];
  // On a phone the form is a sheet that a button opens.
  const form = shellScreen("Tokens-emitir", "/tokens", "Tokens · emitir", lang, {
    width,
    ...sheetOn(width),
    setup: tokensDesk(TOKEN_ROWS),
    ready: async (page) => {
      await TOKENS_READY(page);
      await page.locator(".tokens__open").click();
      await page.locator("[role=dialog]").waitFor();
      await page.evaluate(() => globalThis.document.activeElement?.blur());
    },
  });
  return width === 390 ? [...boards.filter((b) => /^Tokens-(en|es)/.test(b.id)), form] : boards;
}

function forLang(lang) {
  return [
    ...Object.keys(SIGN_IN).map((key) => signInScreen(key, lang)),
    ...Object.entries(SECTIONS).map(([id, s]) => shellScreen(id, s.path, s.title, lang)),
    // On /review: the board cannot rebuild the browser's top layer, and the Inbox's review panel painted over the
    // open palette (RELE-44).
    shellScreen("Paleta", "/review", "Paleta ⌘K abierta", lang, { ready: openPalette }),
    shellScreen("Sin-conexion", "/inbox", "Sin conexión con el desk (reintentando)", lang, {
      setup: (page) => page.route("**/desk/v1/inbox", (route) => route.abort("internetdisconnected")),
      ready: (page) => page.locator('.conn-dot[data-state="retrying"]').waitFor(),
      counts: false,
    }),
    shellScreen("Sin-conexion-total", "/inbox", "Sin conexión con el desk (sin conexión)", lang, {
      setup: (page) => page.route("**/desk/v1/inbox", (route) => route.abort("internetdisconnected")),
      // A second missed read is offline; the tab coming back reads again at once (web/src/shell/connection.ts).
      ready: async (page) => {
        await page.locator('.conn-dot[data-state="retrying"]').waitFor();
        await page.evaluate(() => globalThis.document.dispatchEvent(new Event("visibilitychange")));
        await page.locator('.conn-dot[data-state="offline"]').waitFor();
      },
      counts: false,
    }),
    shellScreen("Salir-error", "/inbox", "Error al cerrar sesión", lang, {
      setup: (page) => page.route("**/desk/v1/session", SIGN_OUT_REFUSED),
      ready: signOutRefused(lang),
    }),
    ...inboxScreens(lang),
    ...requestScreens(lang),
    ...tokenScreens(lang),
    // A tablet: a rail of icons, the list and the unit side by side.
    shellScreen("Inbox-820", "/inbox", "Inbox a 820 px (iPad vertical)", lang, { width: 820, ready: REVIEW_READY }),
  ];
}

function phoneFor(lang) {
  return [
    signInScreen("start", lang, 390),
    shellScreen("Inbox", "/inbox", "Inbox, la lista primero", lang, { width: 390, ready: (page) => page.getByRole("option").first().waitFor() }),
    shellScreen("Seguimiento", "/track", "Seguimiento", lang, { width: 390 }),
    shellScreen("Cuenta", "/account", "Cuenta", lang, { width: 390 }),
    ...inboxScreens(lang, 390),
    ...requestScreens(lang, 390),
    ...tokenScreens(lang, 390),
  ];
}

/** The other appearance, on the screen that has every color, once per width. */
const LIGHT = [1440, 390].map((width) =>
  shellScreen("Inbox-claro", `/inbox/${UNIT}`, "Inbox · apariencia clara", "es", { width, theme: "light", ready: REVIEW_READY }));

const SECTION_OF_PATH = { "/inbox": "Inbox", "/review": "Revision", "/disputes": "Disputas", "/ledger": "Registro", "/requests": "Peticiones", "/tokens": "Tokens", "/track": "Seguimiento", "/account": "Cuenta" };

export default {
  title: "Relevo · todas las pantallas",
  fonts: FONTS,
  pages: [
    { id: "public", name: "Página pública" },
    { id: "signin", name: "Entrar" },
    { id: "desk", name: "Escritorio" },
    { id: "phone", name: "Móvil (390)" },
  ],
  // The shell's links open the same section in the same language and width.
  link(href, screen) {
    const id = SECTION_OF_PATH[new URL(href, BASE).pathname];
    if (!id) return null;
    const [, lang, phone] = /-(en|es)(-movil)?$/.exec(screen.id) ?? [];
    if (!lang) return null;
    const none = phone ? /^(Revision|Disputas|Registro)$/ : /^Seguimiento$/;
    return none.test(id) ? null : `${id}-${lang}${phone ?? ""}`;
  },
  screens: [
    publicScreen("en"), publicScreen("es"), publicScreen("en", 390), publicScreen("es", 390),
    ...forLang("en"),
    ...forLang("es"),
    ...phoneFor("en"),
    ...phoneFor("es"),
    ...LIGHT,
  ],
};
