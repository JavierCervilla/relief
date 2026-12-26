/** The open request, its action bar and the mark sheet (RELE-71). */

import type { FeatureRequest } from "../../api/feature-requests.js";
import { useMark } from "../../requests/use-mark.js";
import { MarkSheet } from "./mark-sheet.js";
import { RequestBar } from "./request-bar.js";
import { RequestFacts } from "./request-parts.js";
import { RequestReview } from "./request-review.js";

interface Props {
  request: FeatureRequest;
  onMarked: (marked: FeatureRequest) => void;
  onExpired: () => void;
}

export function RequestPanel(props: Props) {
  const mark = useMark(props);
  const { request } = props;
  return (
    <section class="panel">
      <div class="panel__scroll">
        <div class="panel__body">
          <RequestReview request={request} />
          <RequestFacts request={request} />
        </div>
      </div>
      <RequestBar request={request} busy={mark.busy} onMark={mark.start} />
      {mark.draft !== null && (
        <MarkSheet id={request.id} draft={mark.draft} onDraft={mark.setDraft}
          busy={mark.busy} error={mark.error} onClose={mark.close}
          onConfirm={() => void mark.confirm()} />
      )}
    </section>
  );
}
