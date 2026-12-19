/**
 * «Mint a token» (RELE-85): what the token is for and, for an agent, its
 * Relevo name. The button stays off until the desk would take the name.
 */

import { useI18n } from "../../i18n/context.js";
import type { MessageKey } from "../../i18n/i18n.js";
import {
  bodyOf,
  SCOPES,
  type MintDraft,
  type Scope,
} from "../../desk-tokens/draft.js";

interface Props {
  draft: MintDraft;
  onDraft: (draft: MintDraft) => void;
  busy: boolean;
  onMint: () => void;
}

function ScopeChoice({ draft, onDraft }: Props) {
  const { t } = useI18n();
  const pick = (scope: Scope) => onDraft({ ...draft, scope });
  return (
    <fieldset class="reasons">
      <legend class="label">{t("tokens.scope")}</legend>
      {SCOPES.map((scope) => {
        const gloss: MessageKey = `tokens.scope.${scope}`;
        return (
          <label key={scope} class="reason">
            <input type="radio" name="token-scope" value={scope}
              checked={draft.scope === scope} onChange={() => pick(scope)} />
            <span class="reason__gloss">{t(gloss)}</span>
            <code class="reason__code mono">{scope}</code>
          </label>
        );
      })}
    </fieldset>
  );
}

function HandleField({ draft, onDraft }: Props) {
  const { t } = useI18n();
  const off = draft.scope === "reader";
  const invalid = !off && draft.handle !== "" && bodyOf(draft) === null;
  return (
    <label class="note tokens__handle">
      <span class="label">{t("tokens.handle")}</span>
      <input type="text" class="mono" value={draft.handle} disabled={off}
        autocomplete="off" spellcheck={false} aria-invalid={invalid}
        aria-describedby="token-handle-hint token-handle-problem"
        onInput={(e) => onDraft({ ...draft, handle: e.currentTarget.value })} />
      <span id="token-handle-hint" class="tokens__hint">
        {t("tokens.handleHint")}
      </span>
      <span id="token-handle-problem" class="note__problem" role="status">
        {invalid ? t("tokens.handleInvalid") : ""}
      </span>
    </label>
  );
}

export function MintForm(props: Props) {
  const { t } = useI18n();
  const ready = bodyOf(props.draft) !== null && !props.busy;
  return (
    <section class="tokens__mint" aria-labelledby="mint-title">
      <h2 id="mint-title" class="label">{t("tokens.mint.title")}</h2>
      <ScopeChoice {...props} />
      <HandleField {...props} />
      <button type="button" class="btn btn--primary" disabled={!ready}
        onClick={props.onMint}>
        {props.busy ? t("action.sending") : t("tokens.mint")}
      </button>
    </section>
  );
}
