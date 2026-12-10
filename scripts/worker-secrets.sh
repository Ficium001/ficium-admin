#!/usr/bin/env bash
# Sets one admin site's Worker secrets for Keycloak sign-in (/sso/*).
#   scripts/worker-secrets.sh <wrangler env>   with KC_CLIENT_SECRET and SESSION_KEY in the environment
# Exit 0 and set nothing when both are empty (sign-in stays on ficium-auth).
# Values are never printed: on a bad SESSION_KEY only its shape is reported.
set -euo pipefail
target="${1:?wrangler env, e.g. portal-uat}"
if [ -z "${KC_CLIENT_SECRET:-}" ] && [ -z "${SESSION_KEY:-}" ]; then
  echo "::notice::${target}: no Keycloak secrets synced; /sso/* stays off"
  exit 0
fi
if [ -z "${KC_CLIENT_SECRET:-}" ] || [ -z "${SESSION_KEY:-}" ]; then
  echo "::error::${target}: set both the client secret and the session key, or neither"
  exit 1
fi
# Copy-paste often adds a line break or spaces: drop all whitespace first.
SESSION_KEY="$(printf '%s' "${SESSION_KEY}" | tr -d '[:space:]')"
KC_CLIENT_SECRET="$(printf '%s' "${KC_CLIENT_SECRET}" | tr -d '[:space:]')"
export SESSION_KEY KC_CLIENT_SECRET
if ! printf '%s' "${SESSION_KEY}" | grep -Eq '^[A-Za-z0-9+/]{43}=$'; then
  len=${#SESSION_KEY}
  case "${SESSION_KEY}" in *=) eq=yes ;; *) eq=no ;; esac
  echo "::error::${target}: SESSION_KEY must be base64 of 32 random bytes: 44 characters ending in = (got length ${len}, ends with =: ${eq})"
  exit 1
fi
umask 077
f="${RUNNER_TEMP:-/tmp}/worker-secrets-${target}.json"
node -e 'process.stdout.write(JSON.stringify({KC_CLIENT_SECRET: process.env.KC_CLIENT_SECRET, SESSION_KEY: process.env.SESSION_KEY}))' > "$f"
npx --yes wrangler@4.169.1 secret bulk "$f" --env "${target}"
rm -f "$f"
