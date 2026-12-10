/**
 * The control that decides: hold on a desk with a mouse, slide on a touch
 * or narrow screen. Approving is in ink, rejecting in red ink (RELE-37).
 */

import { useI18n } from "../../i18n/context.js";
import type { MessageKey } from "../../i18n/i18n.js";
import { SLIDE_QUERY, useMedia } from "../../inbox/use-media.js";
import type { ControlProps } from "./control.js";
import { HoldButton } from "./hold-button.js";
import { SlideControl } from "./slide-control.js";

type Verb = "approve" | "reject";

const WORDS: Record<Verb, Record<"hold" | "slide", [MessageKey, MessageKey]>> =
  {
    approve: {
      hold: ["action.hold", "action.holdName"],
      slide: ["action.slide", "action.slideName"],
    },
    reject: {
      hold: ["reject.hold", "reject.holdName"],
      slide: ["reject.slide", "reject.slideName"],
    },
  };

interface Props extends Pick<ControlProps, "disabled" | "onProgress"> {
  verb: Verb;
  id: string;
  onConfirm: () => void;
}

export function DecideControl({ verb, id, ...rest }: Props) {
  const { t } = useI18n();
  const slide = useMedia(SLIDE_QUERY);
  const [label, name] = WORDS[verb][slide ? "slide" : "hold"];
  const props: ControlProps = {
    ...rest,
    label: t(label),
    name: t(name, { id }),
    release: t("action.release"),
    confirm: t(verb === "approve" ? "action.confirm" : "reject.confirm"),
    tone: verb === "approve" ? "ink" : "red",
  };
  return slide ? <SlideControl {...props} /> : <HoldButton {...props} />;
}
