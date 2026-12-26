/**
 * Borrower lookup from the borrower app (its /api/internal?op=admin-clients), signed with
 * APP_ADMIN_SYNC_SIGNING_KEY like the admin sync and KYC reads. The borrower app owns the data;
 * this site owns who looked, who asked and who approved. Never a database connection.
 */
import { sign } from "./portal-api.js";
import { appEndpoint } from "./app-endpoint.js";

type Env = Record<string, string | undefined>;
export type ClientRow = { client_id: string; full_name: string | null; email: string | null; kyc_status: string; created_at: string; suspended: boolean; closed: boolean };
export type ClientSummary = Record<string, unknown> & { client_id: string; suspended: boolean };
export type SentDocument = { id: string; doc_type: string; file_name: string; doc_date: string | null; sent_at: string | null; unlocked_until: string | null;
  sent_for: { item: string; status: string }[] };
/** What a client asked us in the app. The database there writes it; we answer through the outbox (help.request_updated). */
export type HelpRequest = { id: string; ref: string; kind: string; status: string; created_at: string; updated_at: string; client_id: string; name: string; contact: string;
  document: (Pick<SentDocument, "id" | "doc_type" | "file_name" | "doc_date" | "unlocked_until">) | null; sent_for: SentDocument["sent_for"] | null;
  messages: { from_client: boolean; body: string; at: string }[] };
export type AppHelp = { all: () => Promise<HelpRequest[]>; one: (id: string) => Promise<HelpRequest | null>; sentDocuments: (clientId: string) => Promise<SentDocument[]> };
export type AppClients = { search: (q: string) => Promise<ClientRow[]>; get: (id: string) => Promise<ClientSummary | null> };

export class AppClientsError extends Error {}

/** Signed calls to the borrower app, or null when this site is not connected to it. */
function caller(env: Env, f: typeof fetch) {
  const base = env.APP_ADMIN_SYNC_URL?.trim(), key = env.APP_ADMIN_SYNC_SIGNING_KEY?.trim();
  if (!base || !key) return null;
  return async (body: Record<string, unknown>): Promise<{ status: number; data: any }> => {
    let url: URL;
    try { url = appEndpoint("admin-clients", env); }
    catch (e) { throw new AppClientsError((e as Error).message); }
    const raw = JSON.stringify(body);
    const r = await f(url, {
      method: "POST", body: raw, signal: AbortSignal.timeout(10_000),
      headers: { "Content-Type": "application/json", "Ficium-Signature": sign(raw, key) },
    });
    const data = (await r.json().catch(() => ({}))) as any;
    if (!r.ok && r.status !== 404) throw new AppClientsError(`borrower app answered ${r.status}${data?.error ? ` (${data.error})` : ""}`);
    return { status: r.status, data };
  };
}

export function appHelp(env: Env = process.env, f: typeof fetch = fetch): AppHelp | null {
  const call = caller(env, f);
  return call && {
    all: async () => ((await call({ action: "help" })).data.requests ?? []) as HelpRequest[],
    one: async (id) => ((await call({ action: "help", request_id: id })).data.request ?? null) as HelpRequest | null,
    sentDocuments: async (id) => ((await call({ action: "sent_documents", client_id: id })).data.documents ?? []) as SentDocument[],
  };
}

export function appClients(env: Env = process.env, f: typeof fetch = fetch): AppClients | null {
  const call = caller(env, f);
  return call && {
    search: async (q) => ((await call({ action: "search", q })).data.clients ?? []) as ClientRow[],
    get: async (id) => {
      const r = await call({ action: "client", client_id: id });
      return r.status === 404 ? null : (r.data.client as ClientSummary);
    },
  };
}
