/** Asking the portal: the call, and what goes wrong. The two ways of making it: portal-api.ts, bank-apis.ts. */
export type PortalCall = (path: "query" | "commands", body: Record<string, unknown>, actorToken: string) => Promise<any>;

export class PortalApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
