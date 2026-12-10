import { useRef, useState } from "preact/hooks";

/** A ref that always holds the latest `value`, for callbacks in effects. */
export function useLatest<T>(value: T): { readonly current: T } {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

/**
 * State that a frame loop can read at once: `ref` holds what `set` last
 * set, before the next render shows it as `value`.
 */
export function useMirror<T>(initial: T) {
  const [value, setValue] = useState(initial);
  const ref = useRef(initial);
  const set = (next: T) => {
    ref.current = next;
    setValue(next);
  };
  return { value, ref, set };
}
