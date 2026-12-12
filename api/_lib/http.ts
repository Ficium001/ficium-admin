/**
 * The request/response shape every admin API handler works with (Node server on Railway,
 * the Vercel adapter, and the tests all pass objects of this shape), plus the one handler
 * the "register" pages share: GET returns the view, POST validates the body, runs one
 * api.* function in the admin DB, and returns the fresh view.
 */
import { requireStaffIdentity, AuthError, type Staff } from "./access.js";
import { withAdmin, requestMeta, dbError, type Q, type Meta } from "./admin-db.js";

export type Headers = Record<string, string | string[] | undefined>;
export type Req = { method?: string; headers: Headers; body?: unknown; query?: Record<string, string | string[] | undefined> };
export type Res = { status(code: number): Res; json(body: unknown): void; setHeader(k: string, v: string): void };

export type RegisterDeps = {
  requireStaff: (h: Headers) => Promise<Staff>;
  withAdmin: <T>(s: Staff, m: Meta, fn: (q: Q) => Promise<T>) => Promise<T>;
};
export const registerDeps: RegisterDeps = { requireStaff: requireStaffIdentity, withAdmin };

export type DbCall = { sql: string; params: unknown[] };

/** One register endpoint. `name` is used in logs ("incidents error ..."); `notReady` and
 *  `failed` are the messages for a database without the migration and for any other error. */
export function makeRegisterHandler<V>(opts: {
  name: string;
  notReady: string;
  failed: string;
  view: (q: Q) => Promise<V>;
  parse: (b: Record<string, unknown>) => DbCall | string;
}) {
  return function makeHandler(deps: RegisterDeps) {
    return async function handler(req: Req, res: Res) {
      res.setHeader("Cache-Control", "no-store");
      let staff: Staff;
      try {
        staff = await deps.requireStaff(req.headers);
      } catch (e) {
        const status = e instanceof AuthError ? e.status : 401;
        return res.status(status).json({ error: e instanceof Error ? e.message : "Not signed in", code: e instanceof AuthError ? e.code : undefined });
      }
      const meta = requestMeta(req.headers);
      try {
        if (req.method === "GET") return res.status(200).json(await deps.withAdmin(staff, meta, opts.view));
        if (req.method !== "POST") { res.setHeader("Allow", "GET, POST"); return res.status(405).json({ error: "Method not allowed" }); }
        let b: Record<string, unknown>;
        try {
          b = ((typeof req.body === "string" ? JSON.parse(req.body) : req.body) ?? {}) as Record<string, unknown>;
        } catch {
          return res.status(400).json({ error: "Body must be JSON" });
        }
        const call = opts.parse(b);
        if (typeof call === "string") return res.status(400).json({ error: call });
        return res.status(200).json(await deps.withAdmin(staff, meta, async (q) => { await q(call.sql, call.params); return opts.view(q); }));
      } catch (e: any) {
        const m = dbError(e);
        if (m) return res.status(m.status).json({ error: m.error });
        if (e?.code === "42883") return res.status(503).json({ error: opts.notReady });
        console.error(`${opts.name} error`, e?.code, e?.message);
        return res.status(500).json({ error: opts.failed });
      }
    };
  };
}
