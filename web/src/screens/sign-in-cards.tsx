/** What the sign-in card says in each state. */

import type { SignInState } from "../auth/sign-in-state.js";
import { useI18n } from "../i18n/context.js";

const PRIMARY = "btn btn--primary btn--full";

interface Actions {
  start: () => void;
  restart: () => void;
}

interface StartProps {
  expired: string | null;
  failed: boolean;
  start: () => void;
}

function StartCard(props: StartProps) {
  const { t } = useI18n();
  return (
    <>
      {props.expired !== null && (
        <p class="signin__notice" role="status">
          {t("signin.expired", { path: props.expired })}
        </p>
      )}
      {props.failed && (
        <p class="signin__error" role="alert">
          {t("signin.failed")}
        </p>
      )}
      <h1 class="signin__title">{t("signin.title")}</h1>
      <p class="signin__lead">{t("signin.lead")}</p>
      <button type="button" class={PRIMARY} onClick={props.start}>
        {t("signin.continue")}
      </button>
    </>
  );
}

function CheckEmail(props: { restart: () => void }) {
  const { t } = useI18n();
  return (
    <>
      <span class="signin__sent" aria-hidden="true">
        @
      </span>
      <h1 class="signin__title">{t("signin.checkTitle")}</h1>
      <p class="signin__lead">{t("signin.checkLead")}</p>
      <button type="button" class="btn btn--quiet" onClick={props.restart}>
        {t("signin.restart")}
      </button>
    </>
  );
}

function NotOnDesk(props: { sub: string; restart: () => void }) {
  const { t } = useI18n();
  return (
    <>
      <h1 class="signin__title">{t("signin.notOnDeskTitle")}</h1>
      <p class="signin__lead">{t("signin.notOnDeskLead")}</p>
      <code class="signin__sub mono">{props.sub}</code>
      <button type="button" class="btn btn--full" onClick={props.restart}>
        {t("signin.again")}
      </button>
    </>
  );
}

function Message(props: { text: string; retry?: () => void }) {
  const { t } = useI18n();
  return (
    <>
      <p class="signin__lead" role="status">{props.text}</p>
      {props.retry !== undefined && (
        <button type="button" class={PRIMARY} onClick={props.retry}>
          {t("signin.retry")}
        </button>
      )}
    </>
  );
}

export function CardBody({ state, actions }: {
  state: SignInState;
  actions: Actions;
}) {
  const { t } = useI18n();
  if (state.kind === "check-email") return <CheckEmail restart={actions.restart} />;
  if (state.kind === "not-on-desk") {
    return <NotOnDesk sub={state.sub} restart={actions.restart} />;
  }
  if (state.kind === "finishing") return <Message text={t("signin.busy")} />;
  if (state.kind === "unavailable") return <Message text={t("signin.unavailable")} />;
  if (state.kind === "offline") {
    return <Message text={t("conn.offline")} retry={actions.start} />;
  }
  const expired = state.kind === "start" && state.expired ? state.next : null;
  const failed = state.kind === "failed";
  return <StartCard expired={expired} failed={failed} start={actions.start} />;
}
