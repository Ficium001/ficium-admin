/**
 * server/vercel-adapter.ts
 * ─────────────────────────────────────────────────────────────
 * Runs the api/*.ts handlers, written for Vercel's Node runtime, on a plain
 * node:http server (Railway, behind Cloudflare Tunnel). It reproduces only
 * the parts of Vercel's request/response helpers that the handlers use:
 *
 *   req.query   parsed search params (string | string[])
 *   req.body    lazily parsed by Content-Type (JSON, text, form, else Buffer)
 *   req[Symbol.asyncIterator]  still yields the raw body, for handlers that
 *               read it themselves (api/offer-image.ts uploads)
 *   res.status() / res.json() / res.send() / res.redirect()
 *
 * The body is buffered up front with a hard size cap (Vercel's is 4.5 MB),
 * so a slow or oversized upload cannot hold a handler open.
 */
import type { IncomingMessage, ServerResponse } from "node:http";

export const DEFAULT_MAX_BODY_BYTES = 4_718_592; // 4.5 MiB, Vercel parity

export class BodyTooLargeError extends Error {
  readonly limit: number;
  constructor(limit: number) {
    super(`Request body exceeds ${limit} bytes`);
    this.limit = limit;
  }
}

export async function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  const declared = Number(req.headers["content-length"] ?? "");
  if (Number.isFinite(declared) && declared > limit) throw new BodyTooLargeError(limit);

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer);
    size += buf.length;
    if (size > limit) throw new BodyTooLargeError(limit);
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

export class InvalidJsonError extends Error {}

/** Vercel's body semantics: parse by Content-Type, leave unknown types as a Buffer. */
export function parseBody(raw: Buffer, contentType: string | undefined): unknown {
  if (raw.length === 0) return undefined;
  const type = (contentType ?? "").split(";")[0].trim().toLowerCase();
  if (type === "application/json" || type.endsWith("+json")) {
    try {
      return JSON.parse(raw.toString("utf8"));
    } catch {
      throw new InvalidJsonError("Invalid JSON body");
    }
  }
  if (type === "application/x-www-form-urlencoded") {
    return Object.fromEntries(new URLSearchParams(raw.toString("utf8")));
  }
  if (type.startsWith("text/")) return raw.toString("utf8");
  return raw;
}

export function parseQuery(url: string | undefined): Record<string, string | string[]> {
  const params = new URL(url ?? "/", "http://localhost").searchParams;
  const out: Record<string, string | string[]> = {};
  for (const key of new Set(params.keys())) {
    const all = params.getAll(key);
    out[key] = all.length > 1 ? all : all[0];
  }
  return out;
}

export type VercelRequest = IncomingMessage & {
  query: Record<string, string | string[]>;
  body: unknown;
};

export type VercelResponse = ServerResponse & {
  status(code: number): VercelResponse;
  json(body: unknown): VercelResponse;
  send(body: unknown): VercelResponse;
  redirect(statusOrUrl: number | string, url?: string): VercelResponse;
};

/** Decorates req in place. Throws InvalidJsonError lazily, on first read of req.body. */
export function decorateRequest(req: IncomingMessage, raw: Buffer): VercelRequest {
  const r = req as VercelRequest;
  let parsed = false;
  let value: unknown;
  Object.defineProperty(r, "query", { value: parseQuery(req.url), writable: true, configurable: true });
  Object.defineProperty(r, "body", {
    configurable: true,
    enumerable: true,
    get() {
      if (!parsed) {
        value = parseBody(raw, req.headers["content-type"]);
        parsed = true;
      }
      return value;
    },
    set(v: unknown) {
      value = v;
      parsed = true;
    },
  });
  // The stream was consumed by readBody; replay the exact bytes for handlers
  // that read the raw body themselves (HMAC-signed integration events).
  Object.defineProperty(r, Symbol.asyncIterator, {
    configurable: true,
    value: async function* () {
      if (raw.length) yield raw;
    },
  });
  return r;
}

export function decorateResponse(res: ServerResponse): VercelResponse {
  const r = res as VercelResponse;
  r.status = (code: number) => {
    r.statusCode = code;
    return r;
  };
  r.json = (body: unknown) => {
    if (!r.hasHeader("Content-Type")) r.setHeader("Content-Type", "application/json; charset=utf-8");
    r.end(JSON.stringify(body));
    return r;
  };
  r.send = (body: unknown) => {
    if (body === undefined || body === null) {
      r.end();
    } else if (Buffer.isBuffer(body)) {
      if (!r.hasHeader("Content-Type")) r.setHeader("Content-Type", "application/octet-stream");
      r.end(body);
    } else if (typeof body === "object") {
      return r.json(body);
    } else {
      if (!r.hasHeader("Content-Type")) r.setHeader("Content-Type", "text/plain; charset=utf-8");
      r.end(String(body));
    }
    return r;
  };
  r.redirect = (statusOrUrl: number | string, url?: string) => {
    const code = typeof statusOrUrl === "number" ? statusOrUrl : 307;
    const location = typeof statusOrUrl === "string" ? statusOrUrl : (url ?? "/");
    r.statusCode = code;
    r.setHeader("Location", location);
    r.end();
    return r;
  };
  return r;
}
