/** The mark and the name. The fourth tick is in ink: a person signs. */
export function Brand(props: { class: string }) {
  return (
    <span class={props.class}>
      <span class="logo" aria-hidden="true">
        <span />
        <span />
        <span />
        <span class="logo__ink" />
        <span />
      </span>
      <span class="wordmark">Relevo</span>
    </span>
  );
}
