/**
 * The control that approves, in ink: hold on a desk with a mouse, slide on
 * a touch or narrow screen (RELE-37).
 */

import { useI18n } from "../../i18n/context.js";
import { SLIDE_QUERY, useMedia } from "../../inbox/use-media.js";
import type { ControlProps } from "./control.js";
import { HoldButton } from "./hold-button.js";
import { SlideControl } from "./slide-control.js";

interface Props extends Pick<ControlProps, "disabled" | "onProgress"> {
  id: string;
  onConfirm: () => void;
}

export function DecideControl({ id, ...rest }: Props) {
  const { t } = useI18n();
  const slide = useMedia(SLIDE_QUERY);
  const props: ControlProps = {
    ...rest,
    label: t(slide ? "action.slide" : "action.hold"),
    name: t(slide ? "action.slideName" : "action.holdName", { id }),
    release: t("action.release"),
    confirm: t("action.confirm"),
  };
  return slide ? <SlideControl {...props} /> : <HoldButton {...props} />;
}
