/** Copies a value (a hash, a sha) the person may need in full. */

import { useState } from "preact/hooks";

import { Icon } from "../../shell/icons.js";

export function CopyButton(props: { value: string; name: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(props.value).then(
      () => setCopied(true),
      () => setCopied(false),
    );
  };
  return (
    <button type="button" class="icon-btn copy" aria-label={props.name}
      title={props.name} data-copied={copied} onClick={copy}>
      <Icon name={copied ? "done" : "copy"} size={16} />
    </button>
  );
}
