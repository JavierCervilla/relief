/**
 * The web's root: who is signed in decides between «Sign in» and the
 * shell. The session lives in the desk's HttpOnly cookie; the web only
 * asks the desk whose it is.
 */

import { useCallback, useEffect, useState } from "preact/hooks";

import { getSession, type Session } from "./api/client.js";
import { CALLBACK_PATH } from "./auth/sign-in.js";
import { navigate, usePath } from "./router.js";
import { SignIn } from "./screens/sign-in.js";
import { Shell } from "./shell/shell.js";

type Who = { kind: "asking" } | { kind: "none" } | { kind: "in"; s: Session };

function useWho(path: string) {
  const [who, setWho] = useState<Who>({ kind: "asking" });
  const ask = useCallback(() => {
    void getSession(fetch).then((answer) =>
      setWho(answer.ok ? { kind: "in", s: answer.data } : { kind: "none" }),
    );
  }, []);
  useEffect(ask, [ask]);
  useEffect(() => {
    if (who.kind === "none" && path !== CALLBACK_PATH) {
      navigate(CALLBACK_PATH, true);
    }
  }, [who, path]);
  return { who, ask, setWho };
}

export function App() {
  const path = usePath();
  const { who, ask, setWho } = useWho(path);
  const signedOut = useCallback(() => {
    setWho({ kind: "none" });
    navigate(CALLBACK_PATH, true);
  }, [setWho]);
  if (path === CALLBACK_PATH) return <SignIn onSignedIn={ask} />;
  if (who.kind !== "in") return null;
  return <Shell path={path} session={who.s} onSignedOut={signedOut} />;
}
