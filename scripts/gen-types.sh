#!/usr/bin/env bash
# Generate frontend/src/shared/api/schema.d.ts from the backend OpenAPI schema.
#   scripts/gen-types.sh          write the file
#   scripts/gen-types.sh --check  fail if the committed file differs from a fresh build
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
out="$root/frontend/src/shared/api/schema.d.ts"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

uv run --quiet --directory "$root/backend" python manage.py export_openapi_schema \
  --api config.api.api --output "$tmp/openapi.json" --indent 2
pnpm --silent --dir "$root/scripts/gen-types" exec openapi-typescript "$tmp/openapi.json" \
  --output "$tmp/schema.d.ts" >/dev/null

if [ "${1:-}" = "--check" ]; then
  if ! diff -u "$out" "$tmp/schema.d.ts"; then
    echo "frontend/src/shared/api/schema.d.ts is stale: run 'pnpm gen:types' and commit it." >&2
    exit 1
  fi
  echo "schema.d.ts is up to date."
else
  cp "$tmp/schema.d.ts" "$out"
  echo "Wrote ${out#"$root/"}"
fi
