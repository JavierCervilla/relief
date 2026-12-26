/**
 * The live tokens (RELE-85), as the desk lists them: never the token, of
 * its hash only 8 characters. Each row can be revoked.
 */

import type { TokenListing } from "../../api/tokens.js";
import { useI18n } from "../../i18n/context.js";

interface Props {
  list: readonly TokenListing[];
  onRevoke: (token: TokenListing) => void;
}

/** «2026-12-19 13:30 UTC», as the rest of the desk writes a moment. */
export function stamp(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

function Row({ token, onRevoke }: { token: TokenListing } & Pick<Props, "onRevoke">) {
  const { t } = useI18n();
  return (
    <tr>
      <td class="tokens__who">{token.handle ?? "—"}</td>
      <td class="mono">{token.scope}</td>
      <td class="mono">{token.hash_prefix}</td>
      <td class="tokens__when">
        <time dateTime={token.created_at}>{stamp(token.created_at)}</time>
      </td>
      <td class="tokens__action">
        <button type="button" class="btn btn--quiet btn--danger"
          onClick={() => onRevoke(token)}>
          {t("tokens.revoke")}
        </button>
      </td>
    </tr>
  );
}

export function TokenTable({ list, onRevoke }: Props) {
  const { t } = useI18n();
  return (
    <div class="tokens__scroll">
      <table class="tokens__table">
        <thead>
          <tr>
            <th scope="col">{t("tokens.col.handle")}</th>
            <th scope="col">{t("tokens.col.scope")}</th>
            <th scope="col">{t("tokens.col.hash")}</th>
            <th scope="col">{t("tokens.col.created")}</th>
            <th scope="col">
              <span class="visually-hidden">{t("tokens.col.action")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {list.map((token) => (
            <Row key={token.hash_prefix} token={token} onRevoke={onRevoke} />
          ))}
        </tbody>
      </table>
    </div>
  );
}
