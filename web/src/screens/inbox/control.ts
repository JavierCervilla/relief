/** What every decide control takes (hold and slide, approve and reject). */

export interface ControlProps {
  /** The visible words: «Hold to approve». */
  label: string;
  /** The accessible name, with the unit: «Hold to approve U-…». */
  name: string;
  /** Shown while held: «Release to cancel». */
  release: string;
  /** Shown when a slide is far enough that letting go decides. */
  confirm: string;
  tone: "ink" | "red";
  disabled: boolean;
  onProgress: (progress: number) => void;
  onConfirm: () => void;
}
