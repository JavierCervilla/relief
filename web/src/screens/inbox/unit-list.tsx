/** The proposals, oldest first (brief RELE-37 §5.3). */

import type { UnitSummary } from "../../api/units.js";
import { useI18n } from "../../i18n/context.js";
import type { MessageKey } from "../../i18n/i18n.js";
import { ageOf, utcMinute } from "../../inbox/age.js";
import { ListBox } from "../list-box.js";

interface Props {
  units: UnitSummary[] | null;
  open: string | null;
  loading: boolean;
  onOpen: (id: string, replace: boolean) => void;
}

function Row({ unit }: { unit: UnitSummary }) {
  const { t } = useI18n();
  const age = ageOf(unit.proposed_at, Date.now());
  const level: MessageKey = `level.${unit.level}`;
  return (
    <>
      <span class="unit-row__summary">{unit.summary}</span>
      <span class="unit-row__meta">
        <span class="unit-row__id mono">{unit.id}</span>
        <span>{t(level)}</span>
        <time class="unit-row__when" dateTime={unit.proposed_at}
          title={utcMinute(unit.proposed_at)}>
          {t(age.key, age.vars)}
        </time>
      </span>
    </>
  );
}

export function UnitList({ units, open, loading, onOpen }: Props) {
  const { t } = useI18n();
  return (
    <ListBox items={units} open={open} label={t("inbox.list")} busy={loading}
      onOpen={onOpen} row={(unit) => <Row unit={unit} />} />
  );
}
