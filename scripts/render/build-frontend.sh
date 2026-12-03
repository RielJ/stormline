#!/usr/bin/env bash
# Build command of the Render static site (render.yaml, service weather-truck-routing).
#
# Render runs it from the repo root with Node from NODE_VERSION. pnpm comes from corepack at
# the version pinned in the root package.json ("packageManager"), so Render's build image
# and a laptop install the same lockfile with the same pnpm.
set -euo pipefail

if [[ -z "${VITE_API_BASE_URL:-}" ]]; then
  # Without it the bundle calls /api on the static site itself, whose SPA fallback answers
  # with index.html: the app would sit on "Waking the server…" for 90 s and then fail.
  echo "VITE_API_BASE_URL is not set: set it to the API's https://….onrender.com URL." >&2
  exit 1
fi
case "$VITE_API_BASE_URL" in
  */) echo "VITE_API_BASE_URL must not end with /: the client appends /api/…." >&2; exit 1 ;;
esac

export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
bin_dir="${HOME}/.local/corepack-bin"
mkdir -p "$bin_dir"
corepack enable --install-directory "$bin_dir" pnpm
export PATH="${bin_dir}:${PATH}"

echo "node $(node --version), pnpm $(pnpm --version), API ${VITE_API_BASE_URL}"
pnpm install --frozen-lockfile
pnpm run build
