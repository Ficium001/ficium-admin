# Admin sites on Cloudflare, admin API on Railway

ficium-infra ADR 0007. Vercel was retired on 12 Dec 2026; nothing here
changes it.

A merge to `main` delivers all of this to UAT through `ficium-infra`'s pipeline (`docs/PIPELINE.md` there);
`deploy/pipeline.json` says what this repository builds and in what order it goes live.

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
borrower API). One image (`Dockerfile.api`; its settings on Railway are in
`ficium-infra` `pipeline/railway/railway.ts`), two services per environment:

| Service | ADMIN_SITE | Doppler | Admin DB |
|---|---|---|---|
| `admin-app-api` | `app` | `ficium-admin` / `uat-app`, `prd-app` | Neon `app_admin` |
| `admin-portal-api` | `portal` | `ficium-admin` / `uat-portal`, `prd-portal` | Neon `portal_admin` |

Public networking off; reached only through `cloudflared`.

The local dev auth bypass (`ALLOW_DEV_AUTH`) is refused on any hosted
deployment: Vercel, Railway, or `NODE_ENV=production` (which the image sets).

## Cutover (done 12 Dec 2026)

- `outbox-dispatch` is called by a Supabase cron through `https://admin-app<suffix>.ficium.net/api/outbox-dispatch`
  with an Access service token valid for that path only, plus `CRON_SECRET`.
- Offer images are stored in R2 (`api/_lib/media.ts`), served at `media<suffix>.ficium.net`.
- Vercel, Vercel Blob and the 12-function CI check are gone. Several API files still bundle
  modules behind `?module=` from that limit; splitting them is optional.
