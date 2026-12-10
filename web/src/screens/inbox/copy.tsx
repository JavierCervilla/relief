/** Copies a value (a hash, a sha) the person may need in full. */

import { useState } from "preact/hooks";

export function CopyButton(props: { value: string; name: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(props.value).then(
      () => setCopied(true),
      () => setCopied(false),
    );
  };
  return (
    <button
      type="button"
      class="copy"
      aria-label={props.name}
      title={props.name}
      data-copied={copied}
      onClick={copy}
    >
      <span aria-hidden="true">{copied ? "✓" : "⧉"}</span>
    </button>
  );
}
