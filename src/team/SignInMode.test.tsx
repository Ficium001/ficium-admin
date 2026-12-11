import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SignInMode } from "./TeamPage";
import type { SignInPolicy } from "./api";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const ok: SignInPolicy = { mode: "passkey_only", flow: "staff passkey", passkey_user_verification: "required", passkey_discoverable: true, session_hours: 8 };

describe("Team: staff sign-in mode (read-only)", () => {
  it("states the mode in plain words, green, with no control to change it", () => {
    const html = renderToStaticMarkup(<SignInMode policy={ok} />);
    expect(text(html)).toContain("Passkey only: no password.");
    expect(text(html)).toContain("A sign-in lasts up to 8 h.");
    expect(text(html)).toContain("Changed only through a reviewed change to the identity realm (staff passkey)");
    expect(html).toContain("status ok");
    expect(html).not.toMatch(/<(button|select|input)/);
  });
  it("password + passkey", () => {
    expect(text(renderToStaticMarkup(<SignInMode policy={{ ...ok, mode: "password_and_passkey", flow: "staff browser" }} />)))
      .toContain("Password, then a passkey");
  });
  it("an unknown flow or a weak passkey policy is red", () => {
    const unknown = renderToStaticMarkup(<SignInMode policy={{ ...ok, mode: "unknown", flow: "browser" }} />);
    expect(unknown).toContain("status danger"); expect(text(unknown)).toContain("Check the identity realm now");
    const weak = renderToStaticMarkup(<SignInMode policy={{ ...ok, passkey_user_verification: "preferred" }} />);
    expect(weak).toContain("status danger"); expect(text(weak)).toContain("weaker than required");
  });
  it("a read failure is a warning, not a crash", () => {
    expect(text(renderToStaticMarkup(<SignInMode error="Couldn't reach Keycloak" />)))
      .toBe("Staff sign-in mode could not be read: Couldn't reach Keycloak");
  });
});
