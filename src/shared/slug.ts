/**
 * A bank's sign-in address part (ADR 0009): absa -> absa.portal.ficium.net (UAT:
 * absa.portal-uat.ficium.net), realm bank-absa.
 * portal-api checks it again (with its reserved words) when the change is approved.
 */
/** Suggested from the bank's name, as portal-api suggests it. */
export function suggestSlug(name: string): string {
  const skip = new Set(["ltd", "limited", "plc", "the", "mauritius", "co"]);
  const words = (name.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => !skip.has(w));
  return words.slice(0, 2).join("-").slice(0, 30).replace(/^-+|-+$/g, "");
}
export const slugOk = (s: string) => /^[a-z][a-z0-9-]{1,28}[a-z0-9]$/.test(s) && !s.includes("--");

/** The bank's own portal address on this environment: this site runs at admin-portal-uat.* on UAT. */
export function bankHost(slug: string, host: string = globalThis.location?.hostname ?? ""): string {
  return `${slug}${host.includes("-uat.") ? ".portal-uat.ficium.net" : ".portal.ficium.net"}`;
}
