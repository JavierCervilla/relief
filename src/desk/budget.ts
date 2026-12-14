/**
 * Proposal intake's time budget (RELE-22). `propose_unit` stops waiting at 30 s and intake runs the
 * red test 3 times: without a budget a proposal could be stored after the proposer left, and its
 * retry would store a second one. With it, a proposal is stored within the budget or not at all:
 * every step of intake is awaited `within` the budget's signal, the runs get that signal to stop,
 * and the store is not reached once it has fired.
 */

/** Under `propose_unit`'s 30 s (`REQUEST_TIMEOUT_MS`), so the proposer reads the answer. */
export const INTAKE_BUDGET_MS = 25_000;

/** Intake ran out of its budget: nothing was stored, and the runs were told to stop. */
export class IntakeTimeout extends Error {
  constructor() {
    super("intake did not finish within its time budget: nothing was stored");
  }
}

/**
 * `work`, or an IntakeTimeout as soon as `signal` fires (at once when it already has). `work` is
 * not awaited past that: whatever it answers later is dropped.
 */
export function within<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = (): void => reject(new IntakeTimeout());
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
    // Handled either way: a late rejection of `work` is dropped, never unhandled.
    work.then(
      (value) => {
        signal.removeEventListener("abort", stop);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", stop);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}
