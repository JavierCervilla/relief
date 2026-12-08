/**
 * «Sign in» (RELE-41): the web sends the person to the issuer, which hosts
 * the email step, and finishes the login when the issuer sends them back.
 */

import { useEffect, useState } from "preact/hooks";

import { peekPending, takePending } from "../auth/pending.js";
import { land } from "../auth/landing.js";
import {
  finishSignIn,
  startSignIn,
  type SignInDeps,
  type Start,
} from "../auth/sign-in.js";
import { initialSignIn, type SignInState } from "../auth/sign-in-state.js";
import { useI18n } from "../i18n/context.js";
import { navigate } from "../router.js";
import { LangSwitch } from "../shell/lang-switch.js";
import { Brand } from "../shell/logo.js";
import { CardBody } from "./sign-in-cards.js";

const deps = (): SignInDeps => ({
  fetch,
  store: sessionStorage,
  origin: location.origin,
});

function begin(
  start: Start,
  next: string,
  setState: (s: SignInState) => void,
): void {
  if (start.kind === "go") location.assign(start.url);
  else if (start.kind === "offline") setState({ kind: "offline", next });
  else setState({ kind: "unavailable" });
}

function useSignIn(confirm: () => Promise<boolean>) {
  const query = new URLSearchParams(location.search);
  const [state, setState] = useState<SignInState>(() =>
    initialSignIn(query, peekPending(sessionStorage) !== null),
  );
  useEffect(() => {
    if (state.kind !== "finishing") return;
    void finishSignIn(deps(), query)
      .then((result) => land(result, confirm))
      .then((l) => (l.kind === "go" ? navigate(l.next, true) : setState(l)));
  }, []);
  const start = () => {
    const next = "next" in state ? state.next : "/inbox";
    void startSignIn(deps(), next).then((s) => begin(s, next, setState));
  };
  const restart = () => {
    takePending(sessionStorage);
    start();
  };
  return { state, actions: { start, restart } };
}

export function SignIn(props: { confirm: () => Promise<boolean> }) {
  const { t } = useI18n();
  const { state, actions } = useSignIn(props.confirm);
  return (
    <main class="signin">
      <div class="signin__top">
        <LangSwitch />
      </div>
      <section class="signin__card" aria-live="polite">
        <Brand class="signin__brand" />
        <CardBody state={state} actions={actions} />
      </section>
      {state.kind === "start" && (
        <p class="signin__note">{t("signin.note")}</p>
      )}
    </main>
  );
}
