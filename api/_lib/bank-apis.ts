/**
 * Banks with their own copy of portal-api (ficium-infra ADR 0001 and 0012), seen from the portal admin site.
 *
 *   BANKS_OWN_API=absa,mcb                      which banks (their portal address part)
 *   BANK_API_URL=https://{bank}-api.ficium.net  where each one is
 *   BANK_KEY_ROOT=<secret>                      each copy gets its own signing key, derived from this one
 *
 * Every page keeps asking for "the portal". This file decides which copy that is:
 *
 *   about one bank       the copy that holds it
 *   a list of banks      every copy, put together
 *   the same for all     changes go to every copy (document types, markets, the default fee, a paused channel);
 *                        reads come from the shared one
 *   by a record's id     each copy is asked until one knows it
 *
 * Nothing is left out quietly: if a copy cannot be reached, a list that needs it says so instead of showing
 * fewer banks. A change for all goes to the banks' own copies first and to the shared one last. The shared one is
 * what the four-eyes check compares with, so a change that got stuck half way can simply be approved again.
 */
import { createHmac } from "node:crypto";
import { PortalApiError, type PortalCall } from "./portal-call.js";

type Env = Record<string, string | undefined>;
type Args = Record<string, unknown>;
type Row = Record<string, any>;
type Copy = { bank: string | null; call: PortalCall };   // bank null: the shared one

const SLUG = /^[a-z][a-z0-9-]{1,28}[a-z0-9]$/;

export const ownBanks = (env: Env = process.env): string[] => {
  const names = (env.BANKS_OWN_API ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  for (const n of names) if (!SLUG.test(n) || n === "shared") throw new PortalApiError(503, "config", `BANKS_OWN_API: "${n}" is not a bank`);
  return [...new Set(names)];
};

/** Where one bank's copy is and the key it knows us by. */
export function bankEnv(bank: string, env: Env = process.env): Env {
  const pattern = env.BANK_API_URL?.trim() ?? "", root = env.BANK_KEY_ROOT?.split(",")[0]?.trim() ?? "";
  if (!/^https?:\/\/[^/]*\{bank\}[^/]*\/?$/.test(pattern) || root.length < 32) {
    throw new PortalApiError(503, "config", "BANK_API_URL (with {bank} in the host) and BANK_KEY_ROOT (32 characters or more) are needed for the banks in BANKS_OWN_API");
  }
  return { PORTAL_API_URL: pattern.replace("{bank}", bank), ADMIN_PORTAL_SIGNING_KEY: createHmac("sha256", root).update(`admin:${bank}`).digest("hex") };
}

const LISTS = new Set(["institutions.list", "compliance.overview", "documents.list", "audit.search", "commission.rules", "traffic.banks"]);
const FOR_ALL = new Set(["doc_type.set", "market.set", "holidays.set", "institution.set_anonymous_bids", "api_channel.pause", "api_channel.resume"]);
const BY_ID = new Set(["document.download", "document.review", "commission.end", "traffic.calls"]);
/** Reads that are the same everywhere, except for one figure that each copy counts for itself: [key, figure]. */
const COUNTED: Record<string, [string, string]> = {
  "groups.list": ["slug", "active_members"], "markets.list": ["country", "live_offers"], "doc_types.list": ["code", "documents"],
  "holidays.list": ["id", "banks"],
};

const newest = (a: Row, b: Row) => String(b.occurred_at).localeCompare(String(a.occurred_at));
const byName = (a: Row, b: Row) => String(a.name).localeCompare(String(b.name));

/** One list out of each copy's. */
function together(op: string, args: Args, parts: { bank: string | null; rows: Row[] }[]): Row[] {
  const own = parts.filter((p) => p.bank);
  const shared = parts.find((p) => !p.bank)?.rows ?? [];
  // A bank that moved may have left a record behind in the shared copy: its own copy speaks for it.
  const moved = new Set(own.flatMap((p) => p.rows.map((r) => r.institution_id)).filter(Boolean));
  const history = op === "audit.search" || op === "commission.rules" || op === "documents.list";   // what happened there stays shown
  const mine = shared.filter((r) => history || !r.institution_id || !moved.has(r.institution_id));
  // The default fees are the same everywhere: shown once.
  const theirs = own.flatMap((p) => (op === "commission.rules" ? p.rows.filter((r) => r.institution_id) : p.rows));
  const all = [...mine, ...theirs];
  if (op === "audit.search") return all.sort(newest).slice(0, Math.min(Number(args.limit) || 100, 200));
  if (op === "institutions.list") return all.sort((a, b) => Number(a.approved) - Number(b.approved) || byName(a, b));
  if (op === "compliance.overview") return all.sort((a, b) => Number(a.can_bid) - Number(b.can_bid) || byName(a, b));
  return all;
}

const later = (a: string | null, b: string | null) => (!a ? b : !b ? a : a > b ? a : b);
const slower = (a: number | null, b: number | null) => (a == null ? b : b == null ? a : Math.max(a, b));

/** The live numbers of one channel, over every copy: counts add up, the slowest speed counts, and a channel that is
 *  not in the same state everywhere shows the version that is behind. */
export function traffic(all: Row[]): Row {
  const by = new Map<string, Row>();
  for (const c of all.flatMap((o) => o?.channels ?? [])) {
    const s = by.get(c.key);
    if (!s) { by.set(c.key, { ...c }); continue; }
    for (const k of ["total", "ok", "client_errors", "server_errors", "network_errors", "blocked"]) s[k] = Number(s[k] ?? 0) + Number(c[k] ?? 0);
    for (const k of ["p50_ms", "p95_ms"]) s[k] = slower(s[k] ?? null, c[k] ?? null);
    for (const k of ["hourly_total", "hourly_errors"]) s[k] = (s[k] ?? []).map((n: number, i: number) => n + Number(c[k]?.[i] ?? 0));
    if (later(s.last_error_at ?? null, c.last_error_at ?? null) === c.last_error_at) s.last_error = c.last_error ?? s.last_error;
    for (const k of ["last_ok_at", "last_error_at"]) s[k] = later(s[k] ?? null, c[k] ?? null);
    if (Number(c.applied_version ?? 0) < Number(s.applied_version ?? 0)) { s.applied_version = c.applied_version; s.applied_state = c.applied_state; }
  }
  return { ...all[0], channels: [...by.values()] };
}

const notHere = (e: unknown) => e instanceof PortalApiError && e.status === 404;
const named = (e: unknown, bank: string | null, stuck: boolean) => {
  if (!(e instanceof PortalApiError) || !bank) return e;
  if (e.code === "unreachable") {
    return new PortalApiError(502, "unreachable", `The own portal of ${bank} could not be reached. ${stuck ? "Try again: what is already done is not done twice" : "Nothing was changed"}`);
  }
  return new PortalApiError(e.status, e.code, `${bank}: ${e.message}`);
};

/** `shared` is the portal connection as it always was; `connect` opens the same kind of connection to one copy. */
export function acrossCopies(shared: PortalCall, connect: (env: Env) => PortalCall, env: Env = process.env, now: () => number = Date.now): PortalCall {
  const owners = new Map<string, { copy: Copy; until: number }>();
  let copies: Copy[] | null = null;
  const own = (): Copy[] => (copies ??= ownBanks(env).map((bank) => ({ bank, call: connect(bankEnv(bank, env)) })));
  const all = (): Copy[] => [{ bank: null, call: shared }, ...own()];

  const ask = async (c: Copy, path: "query" | "commands", body: Args, actor: string, stuck = false) => {
    try { return await c.call(path, body, actor); } catch (e) { throw named(e, c.bank, stuck); }
  };
  const each = <T>(cs: Copy[], op: string, args: Args, actor: string): Promise<T[]> =>
    Promise.all(cs.map((c) => ask(c, "query", { op, args }, actor))) as Promise<T[]>;

  /** The copy that holds a bank. Remembered: a bank moves once in its life. */
  async function holder(iid: string, actor: string): Promise<Copy> {
    const known = owners.get(iid);
    if (known && known.until > now()) return known.copy;
    const found = await Promise.allSettled(own().map((c) => ask(c, "query", { op: "institutions.list", args: {} }, actor)));
    let failed: unknown = null;
    found.forEach((f, i) => {
      if (f.status === "rejected") failed = f.reason;
      else for (const r of f.value as Row[]) owners.set(r.institution_id, { copy: own()[i], until: now() + 600_000 });
    });
    const at = owners.get(iid);
    if (at && at.until > now()) return at.copy;
    if (failed) throw failed;                 // it may be the bank that did not answer: never guess
    const copy: Copy = { bank: null, call: shared };
    owners.set(iid, { copy, until: now() + 60_000 });
    return copy;
  }

  /** Each copy numbers its document types itself. The site shows the shared numbers. */
  async function theirDocType(c: Copy, id: unknown, actor: string): Promise<unknown> {
    const [ours, theirs] = await each<Row[]>([{ bank: null, call: shared }, c], "doc_types.list", {}, actor);
    const code = ours.find((t) => t.id === id)?.code;
    const match = theirs.find((t) => t.code === code);
    if (!code || !match) throw new PortalApiError(409, "doc_type_missing", `${c.bank} does not have this document type yet`);
    return match.id;
  }

  return async (path, body, actor) => {
    if (!own().length) return shared(path, body, actor);
    const op = String(body.op), args = (body.args ?? {}) as Args;
    const iid = typeof args.institution_id === "string" && args.institution_id ? args.institution_id : null;

    if (iid && op !== "institution.provision") {
      const c = await holder(iid, actor);
      if (!c.bank) return shared(path, body, actor);
      const a = args.doc_type_id ? { ...args, doc_type_id: await theirDocType(c, args.doc_type_id, actor) } : args;
      return ask(c, path, { ...body, args: a }, actor);
    }
    if (path === "query" && op === "traffic.overview") return traffic(await each<Row>(all(), op, args, actor));
    if (path === "query" && LISTS.has(op)) {
      const cs = all(), rows = await each<Row[]>(cs, op, args, actor);
      return together(op, args, cs.map((c, i) => ({ bank: c.bank, rows: rows[i] ?? [] })));
    }
    if (path === "query" && COUNTED[op]) {
      const [key, figure] = COUNTED[op];
      const [ours, ...theirs] = await each<Row[]>(all(), op, args, actor);
      return ours.map((r) => ({ ...r, [figure]: theirs.reduce((n, t) => n + Number(t.find((x) => x[key] === r[key])?.[figure] ?? 0), Number(r[figure] ?? 0)) }));
    }
    if (path === "commands" && (FOR_ALL.has(op) || op === "commission.set")) {
      let done = false;
      for (const c of own()) {
        try { await ask(c, path, body, actor, done); } catch (e) {
          if (!(e instanceof PortalApiError && e.code === "unchanged")) throw e;    // it is so there already
        }
        done = true;
      }
      return shared(path, body, actor);
    }
    if (BY_ID.has(op)) {
      if (op === "traffic.calls") {     // a request id a bank quotes: one copy has it
        const pages = await each<{ calls: unknown[] }>(all(), op, args, actor);
        return pages.find((p) => p.calls.length) ?? pages[0];
      }
      for (const c of own()) {
        try { return await ask(c, path, body, actor); } catch (e) { if (!notHere(e)) throw e; }
      }
    }
    return shared(path, body, actor);
  };
}
