/** The requests of one state, newest first (RELE-71). */

import type { FeatureRequest } from "../../api/feature-requests.js";
import { useI18n } from "../../i18n/context.js";
import type { MessageKey } from "../../i18n/i18n.js";
import { ageOf } from "../../inbox/age.js";
import { ListBox } from "../list-box.js";

interface Props {
  shown: FeatureRequest[] | null;
  open: string | null;
  label: string;
  onOpen: (id: string, replace: boolean) => void;
}

/** «3 h ago» for an open request; «accepted 2 min ago» for a marked one. */
function When({ request }: { request: FeatureRequest }) {
  const { t } = useI18n();
  const at = request.decision?.at ?? request.created_at;
  const age = ageOf(at, Date.now());
  const text = t(age.key, age.vars);
  if (request.state === "open") return <>{text}</>;
  const key: MessageKey = `requests.row.${request.state}`;
  return <>{t(key, { age: text })}</>;
}

function Row({ request }: { request: FeatureRequest }) {
  return (
    <>
      <span class="unit-row__summary">{request.title}</span>
      <span class="unit-row__meta">
        <span class="visually-hidden">{request.id}</span>
        <span>{request.handle}</span>
        <span class="mono">{request.scope}</span>
        <span class="unit-row__when"><When request={request} /></span>
      </span>
    </>
  );
}

export function RequestList({ shown, open, label, onOpen }: Props) {
  return (
    <ListBox items={shown} open={open} label={label} busy={shown === null}
      onOpen={onOpen} row={(request) => <Row request={request} />} />
  );
}
