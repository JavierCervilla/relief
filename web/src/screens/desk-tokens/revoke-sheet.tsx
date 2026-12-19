/**
 * «Revoke token …» (RELE-85): what the token is, and that revoking it
 * cannot be undone. It keeps the focus; Esc closes it. It stays open until
 * the desk answers, and says a refusal inside it.
 */

import { useRef, useState } from "preact/hooks";

import type { TokenListing } from "../../api/tokens.js";
import { useI18n } from "../../i18n/context.js";
import type { Outcome } from "../../inbox/outcome.js";
import { useTrap } from "../../inbox/use-trap.js";
import { Band } from "../inbox/band.js";
import { stamp } from "./token-table.js";

interface Props {
  token: TokenListing;
  onClose: () => void;
  /** The desk's refusal, or null once it revoked the token. */
  onRevoke: (prefix: string) => Promise<Outcome | null>;
}

function useRevoke({ token, onRevoke }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Outcome | null>(null);
  const confirm = async () => {
    setBusy(true);
    const refused = await onRevoke(token.hash_prefix);
    setBusy(false);
    setError(refused);
  };
  return { busy, error, confirm };
}

interface FootProps {
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

function Foot(p: FootProps) {
  const { t } = useI18n();
  return (
    <footer class="sheet__foot">
      <button type="button" class="btn btn--quiet" data-autofocus=""
        onClick={p.onClose}>
        {t("tokens.cancel")}
      </button>
      <button type="button" class="btn btn--reject" disabled={p.busy}
        onClick={p.onConfirm}>
        {p.busy ? t("action.sending") : t("tokens.revoke.confirm")}
      </button>
    </footer>
  );
}

export function RevokeSheet(p: Props) {
  const { t } = useI18n();
  const root = useRef<HTMLDivElement>(null);
  useTrap(root, p.onClose);
  const { busy, error, confirm } = useRevoke(p);
  const send = () => void confirm();
  const { hash_prefix: prefix, scope, created_at: at } = p.token;
  const vars = { scope, who: p.token.handle ?? "—", date: stamp(at) };
  return (
    <div ref={root} class="sheet" role="dialog" aria-modal="true"
      aria-labelledby="revoke-title">
      <header class="sheet__head">
        <h2 id="revoke-title" class="sheet__title">
          {t("tokens.revoke.title", { prefix })}
        </h2>
      </header>
      {error && <Band outcome={error} onRetry={send} />}
      <p class="tokens__line">{t("tokens.revoke.body", vars)}</p>
      <p class="sheet__hint">{t("tokens.revoke.hint")}</p>
      <Foot busy={busy} onClose={p.onClose} onConfirm={send} />
    </div>
  );
}
