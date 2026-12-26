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
import { useNarrow } from "../../inbox/use-media.js";
import { Page } from "../hub.js";
import { Band } from "../inbox/band.js";
import { Sheet } from "../sheet.js";
import { Toast } from "../split.js";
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
      <h2 id="list-title" class="tokens__count">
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

interface Props {
  onExpired: () => void;
  hold: Hold;
}

type State = ReturnType<typeof useScreen>;

function Form({ s }: { s: State }) {
  const { desk } = s;
  return (
    <>
      <MintForm draft={s.draft} onDraft={s.setDraft} busy={desk.busy}
        onMint={s.mint} />
      {desk.error && <Band outcome={desk.error} onRetry={s.mint} />}
    </>
  );
}

/** The form, beside the list; on a phone, in a sheet a button opens. */
function Mint({ s }: { s: State }) {
  const { t } = useI18n();
  const narrow = useNarrow();
  const [open, setOpen] = useState(false);
  const title = t("tokens.mint.title");
  if (!narrow) {
    return (
      <section class="tokens__mint" aria-labelledby="mint-title">
        <h2 id="mint-title" class="sheet__title">{title}</h2>
        <Form s={s} />
      </section>
    );
  }
  const close = () => setOpen(false);
  return (
    <>
      <button type="button" class="btn btn--primary btn--full tokens__open"
        onClick={() => setOpen(true)}>
        {t("tokens.mint")}
      </button>
      {open && <Sheet title={title} onClose={close}><Form s={s} /></Sheet>}
    </>
  );
}

export function DeskTokensScreen({ onExpired, hold }: Props) {
  const { t } = useI18n();
  const s = useScreen(onExpired);
  const { desk, done } = s;
  // From the click: the token may be minted before its answer is here.
  useHold(hold, desk.busy || desk.minted !== null);
  const live = done === "" ? "" : t("tokens.revoked", { prefix: done });
  return (
    <Page title={t("tokens.title")} lead={t("tokens.lead")}>
      <Toast text={live} />
      {desk.failure && <Band outcome={desk.failure} onRetry={desk.reload} />}
      <div class="tokens">
        {desk.minted
          ? <MintedToken minted={desk.minted} onKept={desk.kept} />
          : <Mint s={s} />}
        <List list={desk.list} onRevoke={s.setRevoking} />
      </div>
      {s.revoking && <RevokeSheet token={s.revoking} onRevoke={s.revoke}
        onClose={() => s.setRevoking(null)} />}
    </Page>
  );
}
