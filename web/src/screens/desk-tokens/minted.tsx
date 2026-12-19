/**
 * The token just minted (RELE-85), shown this once: the desk keeps only
 * its sha256, and the page forgets it when the person says they kept it.
 */

import { useState } from "preact/hooks";

import type { Minted } from "../../api/tokens.js";
import { useI18n } from "../../i18n/context.js";

interface Props {
  minted: Minted;
  onKept: () => void;
}

function useCopy(value: string) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(value).then(
      () => setCopied(true),
      () => setCopied(false),
    );
  };
  return { copied, copy };
}

function TokenField({ minted }: { minted: Minted }) {
  const { t } = useI18n();
  return (
    <label class="note">
      <span class="label">
        {t("tokens.minted.label", { scope: minted.listing.scope })}
      </span>
      <input type="text" class="mono" readOnly value={minted.token}
        data-autofocus="" onFocus={(e) => e.currentTarget.select()} />
    </label>
  );
}

function Actions({ minted, onKept }: Props) {
  const { t } = useI18n();
  const { copied, copy } = useCopy(minted.token);
  return (
    <div class="tokens__minted-actions">
      <button type="button" class="btn btn--primary" onClick={copy}>
        {copied ? t("tokens.copied") : t("tokens.copy")}
      </button>
      <button type="button" class="btn btn--quiet" onClick={onKept}>
        {t("tokens.kept")}
      </button>
    </div>
  );
}

export function MintedToken(props: Props) {
  const { t } = useI18n();
  const { listing } = props.minted;
  const who = listing.handle ?? t("tokens.minted.reader");
  return (
    <section class="tokens__minted" role="status"
      aria-labelledby="minted-title">
      <h2 id="minted-title" class="tokens__minted-title">
        {t("tokens.minted.title", { who })}
      </h2>
      <p>{t("tokens.minted.lead")}</p>
      <TokenField minted={props.minted} />
      <Actions {...props} />
      <p class="tokens__hint">
        {t("tokens.minted.foot", { prefix: listing.hash_prefix })}
      </p>
    </section>
  );
}
