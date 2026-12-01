# Admin sites on Cloudflare, admin API on Railway

ficium-infra ADR 0007. Vercel keeps working until cutover; nothing here
changes it.

## Frontends (Cloudflare Workers, static assets)

One build, four Workers: `{app, portal} x {uat, prd}` (`wrangler.jsonc`).
The site is chosen at deploy time, not build time:

```sh
npm run build
ADMIN_SITE=app    npm run deploy -- --env app-uat
ADMIN_SITE=portal npm run deploy -- --env portal-uat
```

`scripts/write-runtime-config.mjs` writes `dist/config.js` with the site
only. The Workers are attached by route, so `/api/*` and `/auth/*` on each
admin host go through the Tunnel to that site's admin API and to ficium-auth
on the same origin, replacing the Vercel `/auth` rewrite. Both hosts are
behind Cloudflare Access as well as ficium-auth MFA.

## Admin API (Railway)

`server/` runs the `api/*.ts` handlers unchanged (same adapter as the
borrower API). One image (`Dockerfile.api`, `railway.json`), two services per
environment:

| Service | ADMIN_SITE | Doppler | Admin DB |
|---|---|---|---|
| `admin-app-api` | `app` | `ficium-admin` / `uat-app`, `prd-app` | Neon `app_admin` |
| `admin-portal-api` | `portal` | `ficium-admin` / `uat-portal`, `prd-portal` | Neon `portal_admin` |

Public networking off; reached only through `cloudflared`.

The local dev auth bypass (`ALLOW_DEV_AUTH`) is refused on any hosted
deployment: Vercel, Railway, or `NODE_ENV=production` (which the image sets).

## Before cutover

- The 12-function Vercel cap check in CI can go once Vercel is retired.
- `outbox-dispatch` is called by a Supabase cron through a URL in Supabase
  Vault. Access covers the admin host, so the cron sends an Access service
  token valid for that one path (ficium-infra `machine_access.tf`, Ficium001/ficium
  migration `admin_outbox_cf_access`), plus `CRON_SECRET` as before.
- Offer images: uploads go to R2 (`api/_lib/media.ts`) when `R2_*` and
  `MEDIA_PUBLIC_URL` are set; Vercel Blob is the fallback on Vercel only.
  After cutover, re-upload the one legacy image, then delete `@vercel/blob`,
  the fallback and the Blob host in `IMAGE_HOST` and the CSP.
