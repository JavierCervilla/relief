/**
 * «Tokens» (RELE-85): a person mints the desk's tokens, sees each new one
 * once, and revokes them, from the web. The desk mints, keeps only the
 * hash and refuses any token here; the web only shows what it answered.
 */

import { useState } from "preact/hooks";

import type { TokenListing } from "../../api/tokens.js";
import type { MintDraft } from "../../desk-tokens/draft.js";
import { useDeskTokens } from "../../desk-tokens/use-desk-tokens.js";
import { useI18n } from "../../i18n/context.js";
import { useHold, type Hold } from "../../shell/held-expiry.js";
import { Band } from "../inbox/band.js";
import { MintedToken } from "./minted.js";
import { MintForm } from "./mint-form.js";
import { RevokeSheet } from "./revoke-sheet.js";
import { TokenTable } from "./token-table.js";

const START: MintDraft = { scope: "agent", handle: "" };

function List(props: {
  list: readonly TokenListing[] | null;
  onRevoke: (token: TokenListing) => void;
}) {
  const { t } = useI18n();
  if (props.list === null) return null;
  return (
    <section class="tokens__list" aria-labelledby="list-title">
      <h2 id="list-title" class="label">
        {t("tokens.list", { n: props.list.length })}
      </h2>
      {props.list.length === 0
        ? <p class="empty">{t("tokens.empty")}</p>
        : <TokenTable list={props.list} onRevoke={props.onRevoke} />}
      <p class="tokens__hint">{t("tokens.humanNote")}</p>
    </section>
  );
}

function useScreen(onExpired: () => void) {
  const desk = useDeskTokens(onExpired);
  const [draft, setDraft] = useState<MintDraft>(START);
  const [revoking, setRevoking] = useState<TokenListing | null>(null);
  const [done, setDone] = useState("");
  const revoke = async (prefix: string) => {
    const refused = await desk.revoke(prefix);
    if (refused === null) {
      setRevoking(null);
      setDone(prefix);
    }
    return refused;
  };
  const mint = () => {
    void desk.mint(draft).then((ok) => ok && setDraft(START));
  };
  return { desk, draft, setDraft, revoking, setRevoking, done, revoke, mint };
}

/** The title, what the screen is for, and the last revoke, said aloud. */
function Head({ done }: { done: string }) {
  const { t } = useI18n();
  const live = done === "" ? "" : t("tokens.revoked", { prefix: done });
  return (
    <header class="main__head">
      <h1 class="title-l">{t("nav.tokens")}</h1>
      <p class="tokens__lead">{t("tokens.lead")}</p>
      <p class="inbox__live mono" role="status">{live}</p>
    </header>
  );
}

interface Props {
  onExpired: () => void;
  hold: Hold;
}

export function DeskTokensScreen({ onExpired, hold }: Props) {
  const s = useScreen(onExpired);
  const { desk } = s;
  // From the click: the token may be minted before its answer is here.
  useHold(hold, desk.busy || desk.minted !== null);
  return (
    <>
      <Head done={s.done} />
      {desk.failure && <Band outcome={desk.failure} onRetry={desk.reload} />}
      <div class="tokens">
        {desk.minted
          ? <MintedToken minted={desk.minted} onKept={desk.kept} />
          : <MintForm draft={s.draft} onDraft={s.setDraft} busy={desk.busy}
            onMint={s.mint} />}
        {desk.error && <Band outcome={desk.error} onRetry={s.mint} />}
        <List list={desk.list} onRevoke={s.setRevoking} />
      </div>
      {s.revoking && <RevokeSheet token={s.revoking} onRevoke={s.revoke}
        onClose={() => s.setRevoking(null)} />}
    </>
  );
}
