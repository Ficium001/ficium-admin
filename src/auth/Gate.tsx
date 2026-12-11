import { SITE_NAME } from "../site";
import { useEffect, useState, type ReactNode } from "react";
import { hasMfa, isSignedIn, onAuthChange, refresh, startKeycloakSignIn } from "./client";

/** Staff sign in through Keycloak only (ADR 0008; ficium-auth retired 11 Dec 2026). */
export default function Gate({ children }: { children: ReactNode }) {
  return <KeycloakGate>{children}</KeycloakGate>;
}

/** Why the Worker sent us back without a session (/?signin_error=…). */
const SIGNIN_ERRORS: Record<string, string> = {
  passkey_required: "Sign-in needs your passkey. Use the passkey you registered for Ficium.",
  signin_cancelled: "Sign-in was cancelled.",
  signin_expired: "Sign-in took too long. Try again.",
  signin_failed: "Sign-in could not be completed. Try again.",
  signin_unavailable: "The sign-in service is unavailable. Try again shortly.",
};

/**
 * Keycloak: one button. Password and passkey are entered on Keycloak's page;
 * account set-up, password reset and passkey registration happen there too.
 */
function KeycloakGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<"loading" | "out" | "in">("loading");
  const error = new URLSearchParams(location.search).get("signin_error");
  useEffect(() => { refresh().then(() => setState(isSignedIn() && hasMfa() ? "in" : "out")); }, []);
  useEffect(() => onAuthChange(() => setState(isSignedIn() && hasMfa() ? "in" : "out")), []);

  if (state === "loading") return <main className="shell"><p className="muted">Checking your session…</p></main>;
  if (state === "in") return <>{children}</>;
  return (
    <main className="shell auth">
      <h1>{SITE_NAME}</h1>
      <section className="panel form">
        {error && <p className="err" role="alert">{SIGNIN_ERRORS[error] ?? SIGNIN_ERRORS.signin_failed}</p>}
        <div className="actions">
          <button className="primary" onClick={() => startKeycloakSignIn("/")}>Sign in</button>
        </div>
        <p className="hint">Ficium staff only. You will need your passkey.</p>
      </section>
    </main>
  );
}
