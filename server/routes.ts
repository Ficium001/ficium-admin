/**
 * server/routes.ts
 * ─────────────────────────────────────────────────────────────
 * The admin API's routes: one entry per api/*.ts file, at the same
 * /api/<name> path. Explicit, so what is reachable is
 * reviewable here; server/routes.test.ts fails if a handler in api/ is
 * missing. Each endpoint still gates itself to its site (onlyOn), and each
 * site runs as its own service with its own ADMIN_SITE and credentials.
 */
import applications from "../api/applications.js";
import audit from "../api/audit.js";
import clients from "../api/clients.js";
import commission from "../api/commission.js";
import compliance from "../api/compliance.js";
import institutions from "../api/institutions.js";
import kycReviews from "../api/kyc-reviews.js";
import kyc from "../api/kyc.js";
import offerMedia from "../api/offer-media.js";
import offers from "../api/offers.js";
import outboxDispatch from "../api/outbox-dispatch.js";
import team from "../api/team.js";
import { MEDIA_LIMITS } from "../api/_lib/offers.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Handler = (req: any, res: any) => unknown;

export const ROUTES: Readonly<Record<string, Handler>> = Object.freeze({
  "/api/applications": applications,
  "/api/audit": audit,
  "/api/clients": clients,
  "/api/commission": commission,
  "/api/compliance": compliance,
  "/api/institutions": institutions,
  "/api/kyc-reviews": kycReviews,
  "/api/kyc": kyc,
  "/api/offer-media": offerMedia,
  "/api/offers": offers,
  "/api/outbox-dispatch": outboxDispatch,
  "/api/team": team,
});

/** Routes that take more than the usual body, and how much. Who calls is checked before any of it is read. */
export const UPLOADS: Readonly<Record<string, number>> = Object.freeze({ ["/api/offer-media"]: MEDIA_LIMITS.videoBytes });
