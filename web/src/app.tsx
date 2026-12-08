/**
 * The web's root: who is signed in decides between «Sign in» and the
 * shell. The session lives in the desk's HttpOnly cookie; the web only
 * asks the desk whose it is. Every redirect waits for `who` to hold the
 * desk's current answer: a stale «no session» never sends a person who
 * just signed in back to «Sign in».
 */

import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import { getSession, type Session } from "./api/client.js";
import { CALLBACK_PATH } from "./auth/sign-in.js";
import { navigate, signInPath, usePath } from "./router.js";
import { SignIn } from "./screens/sign-in.js";
import { Shell } from "./shell/shell.js";

type Who = { kind: "asking" } | { kind: "none" } | { kind: "in"; s: Session };

/**
 * `who`, where only the latest word counts: the boot's «no session», asked
 * before the sign-in set the cookie, may arrive after the desk confirmed
 * the new one, and must not undo it.
 */
function useLatestWho() {
  const [who, set] = useState<Who>({ kind: "asking" });
  const turn = useRef(0);
  const claim = useCallback(() => {
    turn.current += 1;
    const mine = turn.current;
    return (next: Who) => {
      if (mine === turn.current) set(next);
    };
  }, []);
  return { who, claim };
}

/** A path with no session goes to «Sign in», keeping the way back. */
function useSignInRedirect(who: Who, path: string) {
  useEffect(() => {
    if (who.kind === "none" && path !== CALLBACK_PATH) {
      navigate(signInPath(path), true);
    }
  }, [who, path]);
}

function useWho(path: string) {
  const { who, claim } = useLatestWho();
  useEffect(() => {
    const setWho = claim();
    void getSession(fetch).then((answer) =>
      setWho(answer.ok ? { kind: "in", s: answer.data } : { kind: "none" }),
    );
  }, [claim]);
  useSignInRedirect(who, path);
  /** Asks the desk again; true once `who` holds the new session. */
  const confirm = useCallback(async () => {
    const setWho = claim();
    const answer = await getSession(fetch);
    if (!answer.ok) return false;
    setWho({ kind: "in", s: answer.data });
    return true;
  }, [claim]);
  /** The session is gone: `who` says so first, then the page moves. */
  const leave = useCallback((target: string) => {
    claim()({ kind: "none" });
    navigate(target, true);
  }, [claim]);
  return { who, confirm, leave };
}

export function App() {
  const path = usePath();
  const { who, confirm, leave } = useWho(path);
  const signedOut = useCallback(() => leave(CALLBACK_PATH), [leave]);
  const expired = useCallback(
    () => leave(signInPath(location.pathname, true)),
    [leave],
  );
  if (path === CALLBACK_PATH) return <SignIn confirm={confirm} />;
  if (who.kind !== "in") return null;
  return (
    <Shell
      path={path}
      session={who.s}
      onSignedOut={signedOut}
      onExpired={expired}
    />
  );
}
