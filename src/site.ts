/**
 * Which admin site this page is: app (borrower-app admin) or portal
 * (institution-portal admin). One build serves both, and is promoted
 * unchanged from UAT to production: on Cloudflare the deploy step writes
 * /config.js with the site (scripts/write-runtime-config.mjs). Locally and
 * on Vercel, /config.js is an empty default and VITE_ADMIN_SITE is used.
 */
export type Site = "app" | "portal";

declare global {
  interface Window {
    __FICIUM_CONFIG__?: { site?: string; auth?: string };
  }
}

const runtimeSite = typeof window !== "undefined" ? window.__FICIUM_CONFIG__?.site : undefined;
const chosen = runtimeSite || import.meta.env.VITE_ADMIN_SITE;

export const SITE: Site = chosen === "portal" ? "portal" : "app";
export const SITE_NAME = SITE === "portal" ? "Ficium Portal Admin" : "Ficium App Admin";

/** How staff sign in: "keycloak" (/sso/*, passkey) or "ficium-auth" (/auth/*, until it retires). */
export type AuthMode = "keycloak" | "ficium-auth";
const runtimeAuth = typeof window !== "undefined" ? window.__FICIUM_CONFIG__?.auth : undefined;
export const AUTH_MODE: AuthMode = runtimeAuth === "keycloak" ? "keycloak" : "ficium-auth";
