#!/usr/bin/env bash
# Build only, or publish the already-built output as a preview or as production.
set -euo pipefail

repo="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../.." && pwd)"
scope=questili
project=avalon-flow-app
origin=https://app.avalonflow.app

case "${1:-}" in
  --build-only)
    [[ $# == 1 ]] || exit 2
    scratch="$(mktemp -d "${TMPDIR:-/tmp}/avalon-hosted.XXXXXXXX")"
    trap 'rm -rf -- "$scratch"' EXIT
    mkdir "$scratch/app-links"
    # The settings may still carry the names they had before the rename.
    export AVALON_APPLE_TEAM_ID="${AVALON_APPLE_TEAM_ID:-${KIN_APPLE_TEAM_ID:-}}"
    export AVALON_ANDROID_CERT_SHA256="${AVALON_ANDROID_CERT_SHA256:-${KIN_ANDROID_CERT_SHA256:-}}"
    node "$repo/ops/avalon/hosted-app/app-links.ts" "$scratch/app-links"
    cd "$repo"
    node scripts/avalon-brand.ts --target "$scratch/source"
    (
      cd "$scratch/source"
      # No inherited Clerk, relay, traces, update repositories, backend URL or Vercel variables.
      env -i HOME="$HOME" PATH="$PATH" TMPDIR="${TMPDIR:-/tmp}" CI=1 \
        vp install --frozen-lockfile --ignore-scripts --filter '@t3tools/scripts...' --filter '@t3tools/web...'
      env -i HOME="$HOME" PATH="$PATH" TMPDIR="${TMPDIR:-/tmp}" CI=1 \
        VITE_HOSTED_APP_URL="$origin" VITE_HOSTED_APP_CHANNEL=avalon T3CODE_WEB_SOURCEMAP=0 \
        VITE_AVALON_BUILD_COMMIT="$(git -C "$repo" rev-parse HEAD)" \
        vp run --filter @t3tools/web build
    )
    mkdir -p "$scratch/deploy/.vercel/output"
    mv "$scratch/source/apps/web/dist" "$scratch/deploy/.vercel/output/static"
    mv "$scratch/app-links/"*.json "$scratch/deploy/.vercel/output/static/.well-known/"
    cp -R "$repo/ops/avalon/hosted-app/legal" "$scratch/deploy/.vercel/output/static/legal"
    cp -R "$repo/ops/avalon/hosted-app/download" "$scratch/deploy/.vercel/output/static/download"
    cp "$repo/ops/avalon/hosted-app/vercel-output.json" "$scratch/deploy/.vercel/output/config.json"
    cp "$repo/ops/avalon/hosted-app/phone-link.html" "$scratch/deploy/.vercel/output/static/"
    trap 'rm -rf -- "$scratch/source" "$scratch/app-links"' EXIT
    printf 'Prebuilt output: %s\n' "$scratch/deploy"
    ;;
  --preview)
    [[ $# == 2 && -f "$2/.vercel/output/static/index.html" ]] || exit 2
    # Vercel forces the first deploy to production, even with --target=preview.
    unset VERCEL_PROJECT_ID VERCEL_ORG_ID VERCEL_PROJECT_NAME
    vercel project inspect "$project" --scope "$scope" >/dev/null
    deployments="$(vercel ls "$project" --environment production --scope "$scope")"
    if ! printf '%s\n' "$deployments" | rg -q '^https://[[:alnum:].-]+\.vercel\.app$'; then
      echo 'Refusing to deploy: no prior production deployment can be verified.' >&2
      exit 1
    fi
    cd "$2"
    vercel link --project "$project" --scope "$scope" --yes
    vercel deploy --prebuilt --target=preview --scope "$scope"
    ;;
  --production)
    [[ $# == 2 && -f "$2/.vercel/output/static/index.html" ]] || exit 2
    # Without these, invites and sign-ins stop opening the installed phone apps.
    for file in apple-app-site-association.json assetlinks.json; do
      if ! grep -q 'com\.gldroger\.kin' "$2/.vercel/output/static/.well-known/$file"; then
        echo "Refusing to publish: .well-known/$file names no phone app. Build again with AVALON_APPLE_TEAM_ID and AVALON_ANDROID_CERT_SHA256 set." >&2
        exit 1
      fi
    done
    unset VERCEL_PROJECT_ID VERCEL_ORG_ID VERCEL_PROJECT_NAME
    cd "$2"
    vercel link --project "$project" --scope "$scope" --yes
    vercel deploy --prebuilt --prod --scope "$scope"
    ;;
  *)
    echo "Usage: $0 --build-only | --preview <prebuilt-directory> | --production <prebuilt-directory>" >&2
    exit 2
    ;;
esac
