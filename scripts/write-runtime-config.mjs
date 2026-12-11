#!/usr/bin/env node
/**
 * Writes <dist>/config.js for one admin site at deploy time. The JS bundle is
 * not rebuilt, so the build that passed UAT is the build that reaches
 * production.
 *
 *   ADMIN_SITE=app|portal node scripts/write-runtime-config.mjs dist
 *
 * Staff always sign in through Keycloak (/sso/*, the site's Worker), so there
 * is no sign-in setting here.
 *
 * Only public values are written: config.js is served to every visitor, and
 * the admin site reaches its API and sign-in on its own origin.
 */
import { writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

function fail(msg) {
  console.error(`write-runtime-config: ${msg}`);
  process.exit(1);
}

const dist = process.argv[2];
if (!dist || !existsSync(dist)) fail(`build directory "${dist ?? ""}" not found (run the build first)`);

const site = (process.env.ADMIN_SITE ?? "").trim();
if (site !== "app" && site !== "portal") fail(`ADMIN_SITE must be "app" or "portal", got "${site}"`);

const cfg = { site };

writeFileSync(
  join(dist, "config.js"),
  "// Generated at deploy by scripts/write-runtime-config.mjs. Public values only.\n" +
    `window.__FICIUM_CONFIG__ = Object.freeze(${JSON.stringify(cfg)});\n`,
);
console.log(`write-runtime-config: site=${site} -> ${join(dist, "config.js")}`);
