// The screens of Relevo's living canvas (living-canvas skill, RELE-42): «Sign in» in every state a person
// meets and the desk's shell with each section, in English and Spanish, at 1440 and, where the layout
// changes (the shell stacks below 768 px), at 390.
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

/** The language the web reads from the browser's storage, set before it loads. */
async function useLang(page, lang) {
  await page.addInitScript((l) => localStorage.setItem("relevo.lang", l), lang);
}

// Every shell board signs in as the one sample person, and the desk gives a person a burst of 30 requests,
// then one a second (SESSION_BURST, src/http/rate-limit.ts). A shell board spends about two (session and
// inbox), so opening them back to back drained the burst and what opened the shell next got a 429 (RELE-42
// round 4, H9). A fixed pause before each one lets the real bucket refill, whatever the machine's speed.
const SHELL_PAUSE_MS = 1000;

async function signedIn(page, context, lang) {
  await new Promise((done) => setTimeout(done, SHELL_PAUSE_MS));
  await useLang(page, lang);
  await context.addCookies([
    { name: "__Host-relevo_session", value: SESSION, url: "https://localhost", secure: true, httpOnly: true, sameSite: "Lax" },
  ]);
}

/** The shell is ready once the desk's inbox filled the counts. */
const shellReady = (page) => page.locator(".nav-item .count").first().waitFor();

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
  Inbox: { path: "/inbox", title: "Inbox, con contadores" },
  Revision: { path: "/review", title: "Needs review" },
  Disputas: { path: "/disputes", title: "Disputes" },
  Registro: { path: "/ledger", title: "Ledger" },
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
    locale: lang === "es" ? "es-ES" : "en-US",
    setup: async (page) => {
      await useLang(page, lang);
      if (state.setup) await state.setup(page);
    },
    ready: (page) => state.ready(page, lang),
  };
}

function shellScreen(id, path, title, lang, { width = 1440, setup, ready, counts = true } = {}) {
  const phone = width === 390 ? "-movil" : "";
  return {
    id: `${id}-${lang}${phone}`,
    page: width === 390 ? "phone" : "desk",
    title: `${title} · ${TEXT[lang].lang}${phone ? " · 390" : ""}`,
    url: `${BASE}${path}`,
    width,
    locale: lang === "es" ? "es-ES" : "en-US",
    setup: async (page, context) => {
      await signedIn(page, context, lang);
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
    locale: lang === "es" ? "es-ES" : "en-US",
    ready: (page) => page.locator("h1").waitFor(),
  };
}

function forLang(lang) {
  return [
    ...Object.keys(SIGN_IN).map((key) => signInScreen(key, lang)),
    ...Object.entries(SECTIONS).map(([id, s]) => shellScreen(id, s.path, s.title, lang)),
    shellScreen("Paleta", "/inbox", "Paleta ⌘K abierta", lang, { ready: openPalette }),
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
  ];
}

function phoneFor(lang) {
  return [
    signInScreen("start", lang, 390),
    shellScreen("Inbox", "/inbox", "Inbox, con contadores", lang, { width: 390 }),
    shellScreen("Paleta", "/inbox", "Paleta ⌘K abierta", lang, { width: 390, ready: openPalette }),
  ];
}

const SECTION_OF_PATH = { "/inbox": "Inbox", "/review": "Revision", "/disputes": "Disputas", "/ledger": "Registro" };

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
    return phone && id !== "Inbox" ? null : `${id}-${lang}${phone ?? ""}`;
  },
  screens: [
    publicScreen("en"), publicScreen("es"), publicScreen("en", 390), publicScreen("es", 390),
    ...forLang("en"),
    ...forLang("es"),
    ...phoneFor("en"),
    ...phoneFor("es"),
  ],
};
