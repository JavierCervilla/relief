/**
 * «Sign in» (RELE-41): the web sends the person to the issuer, which hosts
 * the email step, and finishes the login when the issuer sends them back.
 */

import { useEffect, useState } from "preact/hooks";

import { peekPending, takePending } from "../auth/pending.js";
import {
  finishSignIn,
  startSignIn,
  type Finish,
  type SignInDeps,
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

function afterFinish(result: Finish, onSignedIn: () => void): SignInState {
  if (result.kind === "signed-in") {
    navigate(result.next, true);
    onSignedIn();
    return { kind: "finishing" };
  }
  if (result.kind === "not-on-desk") return result;
  return { kind: "failed", next: "/inbox" };
}

function useSignIn(onSignedIn: () => void) {
  const query = new URLSearchParams(location.search);
  const [state, setState] = useState<SignInState>(() =>
    initialSignIn(query, peekPending(sessionStorage) !== null),
  );
  useEffect(() => {
    if (state.kind !== "finishing") return;
    void finishSignIn(deps(), query).then((r) =>
      setState(afterFinish(r, onSignedIn)),
    );
  }, []);
  const start = () => {
    const next = "next" in state ? state.next : "/inbox";
    void startSignIn(deps(), next).then((url) =>
      url === null ? setState({ kind: "unavailable" }) : location.assign(url),
    );
  };
  const restart = () => {
    takePending(sessionStorage);
    start();
  };
  return { state, actions: { start, restart } };
}

export function SignIn(props: { onSignedIn: () => void }) {
  const { t } = useI18n();
  const { state, actions } = useSignIn(props.onSignedIn);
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
