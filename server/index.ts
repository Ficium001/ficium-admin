/**
 * server/index.ts
 * ─────────────────────────────────────────────────────────────
 * Admin API as one long-running Node service per admin site (Railway,
 * Singapore), behind Cloudflare Tunnel. ADMIN_SITE (app | portal) selects the site.
 * See ficium-infra docs/adr/0007.
 *
 *   PORT                    listen port (Railway sets it)
 *   HOST                    default "::" (Railway private networking is IPv6)
 *   TRUST_CF_CONNECTING_IP  "true" only once public networking is OFF and the
 *                           Tunnel is the sole way in: then Cloudflare's
 *                           CF-Connecting-IP is the real client and replaces
 *                           any client-sent X-Forwarded-For (rate limits key
 *                           on it). Otherwise the header could be forged.
 *   MAX_BODY_BYTES          default 4.5 MiB (UPLOADS in routes.ts take more)
 *
 * Stateless by design so it can run as several replicas: anything that must
 * be shared lives in Postgres, never in process memory.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import {
  BodyTooLargeError,
  DEFAULT_MAX_BODY_BYTES,
  InvalidJsonError,
  decorateRequest,
  decorateResponse,
  readBody,
} from "./vercel-adapter.js";
import { ROUTES, UPLOADS } from "./routes.js";
import { AuthError, requireStaff } from "../api/_lib/access.js";

const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? "::";
const MAX_BODY = Number(process.env.MAX_BODY_BYTES ?? DEFAULT_MAX_BODY_BYTES);
const TRUST_CF = process.env.TRUST_CF_CONNECTING_IP === "true";
const HANDLER_TIMEOUT_MS = 30_000; // longest handler budget
const UPLOAD_TIMEOUT_MS = 120_000; // 20 MB on a slow line; the handler's budget starts once it is in
const SHUTDOWN_GRACE_MS = 25_000;

let draining = false;

function applyBaseHeaders(res: ServerResponse, requestId: string): void {
  res.setHeader("X-Request-Id", requestId);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  // API responses are per-user; a handler that wants caching sets its own.
  res.setHeader("Cache-Control", "no-store");
}

function normaliseClientIp(req: IncomingMessage): void {
  if (!TRUST_CF) return;
  const cf = req.headers["cf-connecting-ip"];
  if (typeof cf === "string" && cf) req.headers["x-forwarded-for"] = cf;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const requestId = typeof req.headers["cf-ray"] === "string" ? String(req.headers["cf-ray"]) : randomUUID();
  req.headers["x-request-id"] = requestId; // never the caller's own: it goes in the audit trail
  applyBaseHeaders(res, requestId);
  const path = new URL(req.url ?? "/", "http://localhost").pathname.replace(/\/+$/, "") || "/";

  // Liveness/readiness for Railway. No database call: a DB blip must not make
  // the platform kill every replica at once.
  if (path === "/healthz") {
    return sendJson(res, draining ? 503 : 200, { ok: !draining });
  }

  const handler = ROUTES[path];
  if (!handler) return sendJson(res, 404, { ok: false, error: "Not found" });

  normaliseClientIp(req);

  let raw: Buffer;
  try {
    if (UPLOADS[path]) await requireStaff(req.headers);
    raw = await readBody(req, UPLOADS[path] ?? MAX_BODY);
  } catch (err) {
    if (err instanceof AuthError) return sendJson(res, err.status, { ok: false, error: err.message });
    if (err instanceof BodyTooLargeError) return sendJson(res, 413, { ok: false, error: "Payload too large" });
    throw err;
  }

  const vreq = decorateRequest(req, raw);
  const vres = decorateResponse(res);

  const timer = setTimeout(() => {
    if (!res.writableEnded) {
      console.error(JSON.stringify({ level: "error", msg: "handler_timeout", path, requestId }));
      sendJson(res, 504, { ok: false, error: "Timed out" });
    }
  }, HANDLER_TIMEOUT_MS);

  try {
    await handler(vreq, vres);
  } catch (err) {
    if (err instanceof InvalidJsonError) return sendJson(res, 400, { ok: false, error: "Invalid JSON body" });
    // Log the real error server-side; never leak it to the client.
    console.error(JSON.stringify({
      level: "error",
      msg: "unhandled_exception",
      path,
      requestId,
      error: err instanceof Error ? err.message : String(err),
      type: err instanceof Error ? err.name : typeof err,
    }));
    sendJson(res, 500, { ok: false, error: "Internal error" });
  } finally {
    clearTimeout(timer);
  }
}

const server = createServer((req, res) => {
  handle(req, res).catch((err) => {
    console.error(JSON.stringify({ level: "error", msg: "request_failed", error: String(err) }));
    sendJson(res, 500, { ok: false, error: "Internal error" });
  });
});

// cloudflared keeps connections open; outlive its idle timeout so the origin
// never closes a connection the tunnel is about to reuse.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
server.requestTimeout = UPLOAD_TIMEOUT_MS;

server.on("listening", () => {
  const addr = server.address();
  const host = typeof addr === "object" && addr ? addr.address : String(addr);
  console.log(JSON.stringify({ level: "info", msg: "listening", host, port: PORT, routes: Object.keys(ROUTES).length }));
});

function listen(host: string): void {
  server.listen(PORT, host);
}

// "::" is dual-stack where IPv6 exists (Railway). On a host without IPv6,
// fall back to IPv4 rather than crash, unless HOST was set explicitly.
server.once("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EAFNOSUPPORT" && HOST === "::" && !process.env.HOST) {
    console.warn(JSON.stringify({ level: "warn", msg: "ipv6_unavailable_falling_back", host: "0.0.0.0" }));
    listen("0.0.0.0");
    return;
  }
  throw err;
});
listen(HOST);

// Railway sends SIGTERM on deploy: fail health checks, finish in-flight
// requests, then exit. Zero-downtime with two or more replicas.
function shutdown(signal: string): void {
  if (draining) return;
  draining = true;
  console.log(JSON.stringify({ level: "info", msg: "draining", signal }));
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), SHUTDOWN_GRACE_MS).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
