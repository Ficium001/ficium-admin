/**
 * Which service URLs this API may call with a signed request.
 *
 * https anywhere, plain http only to localhost (dev) or a Railway private hostname
 * (<service>.railway.internal). Railway's private network is reachable only from inside the
 * project and is encrypted between hosts (WireGuard), and every call on it is still signed, so the
 * services talk to each other without leaving Railway or passing Cloudflare. Any other http URL is
 * a configuration mistake and is refused.
 */
export function isAllowedServiceUrl(u: URL): boolean {
  if (u.username || u.password) return false;
  if (u.protocol === "https:") return true;
  if (u.protocol !== "http:") return false;
  return ["localhost", "127.0.0.1"].includes(u.hostname) || /^[a-z0-9-]+\.railway\.internal$/.test(u.hostname);
}

/** Where this API runs, for the Services page. Railway sets RAILWAY_ENVIRONMENT on every service. */
export const runsOn = (env: Record<string, string | undefined> = process.env): "Railway" | "Vercel" =>
  env.RAILWAY_ENVIRONMENT ? "Railway" : "Vercel";
