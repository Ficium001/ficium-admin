import { SITE, SITE_NAME } from "../site";
import { useEffect, useState, type ReactNode } from "react";
import { hasMfa, isSignedIn, onAuthChange, refresh, startKeycloakSignIn } from "./client";
import { Mark } from "../ui/Mark";

/** Staff sign in through Keycloak only (ADR 0008; ficium-auth retired 11 Dec 2026). */

/** Why the Worker sent us back without a session (/?signin_error=…). */
const SIGNIN_ERRORS: Record<string, string> = {
  passkey_required: "Sign-in needs your passkey. Use the passkey you registered for Ficium.",
  signin_cancelled: "Sign-in was cancelled.",
  signin_expired: "Sign-in took too long. Try again.",
  signin_failed: "Sign-in could not be completed. Try again.",
  signin_unavailable: "The sign-in service is unavailable. Try again shortly.",
};

/**
 * One button: the passkey is asked for on Keycloak's page; account set-up and passkey
 * registration happen there too. After signing in you return to the page you asked for.
 */
export default function Gate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<"loading" | "out" | "in">("loading");
  const [leaving, setLeaving] = useState(false);
  const error = new URLSearchParams(location.search).get("signin_error");
  useEffect(() => { refresh().then(() => setState(isSignedIn() && hasMfa() ? "in" : "out")); }, []);
  useEffect(() => onAuthChange(() => setState(isSignedIn() && hasMfa() ? "in" : "out")), []);

  if (state === "in") return <>{children}</>;
  return (
    <main className="signin">
      <div className="signin-form">
        <p className="brand"><Mark /><span><b>Ficium</b><small>{SITE === "portal" ? "Portal admin" : "App admin"}</small></span></p>
        {state === "loading" ? <p className="muted" role="status">Checking your session…</p> : <>
          <h1>Sign in to {SITE_NAME.replace("Ficium ", "")}</h1>
          <p className="muted">{SITE === "portal" ? "Banks, compliance and commission." : "Borrowers, products and the borrower app."}</p>
          {error && <p className="status danger" role="alert">{SIGNIN_ERRORS[error] ?? SIGNIN_ERRORS.signin_failed}</p>}
          <button className="primary" disabled={leaving} onClick={() => { setLeaving(true); startKeycloakSignIn("/"); }}>{leaving ? "Opening sign-in…" : "Sign in with your passkey"}</button>
          <p className="hint">Ficium staff only.</p>
        </>}
      </div>
      <div className="signin-side" aria-hidden="true"><Mark plain /></div>
    </main>
  );
}
