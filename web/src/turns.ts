/**
 * Only the latest word counts: each `claim()` gives a setter that applies
 * its value only while no later claim was made. The boot's «no session»,
 * asked before the sign-in set the cookie, may arrive after the desk
 * confirmed the new session, and must not undo it.
 */
export function turnGuard<T>(set: (value: T) => void) {
  let turn = 0;
  return () => {
    turn += 1;
    const mine = turn;
    return (value: T) => {
      if (mine === turn) set(value);
    };
  };
}
