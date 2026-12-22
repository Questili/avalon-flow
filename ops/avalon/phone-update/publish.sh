#!/usr/bin/env bash
set -euo pipefail

die() { printf '%s\n' "$*" >&2; exit 1; }

usage() {
  die "Usage: $0 <full commit SHA> [--feed self|expo] [--platform ios|android] [--print-only]
       $0 <full commit SHA> --build-only (--first | --previous <dir-or-origin>) [--platform ios|android]
       $0 <full commit SHA> --build-only --previous <local-feed-dir> --platform ios|android --rollback-to-embedded <installed-runtime>
       $0 --deploy <directory>"
}

cd "$(dirname "$0")"
repo=$(git rev-parse --show-toplevel)
cd "$repo"

if [[ ${1:-} == --deploy ]]; then
  [[ $# == 2 && -f "$2/.vercel/output/config.json" &&
    -f "$2/.vercel/output/static/index.json" ]] || usage
  : "${AVALON_UPDATES_VERCEL_PROJECT:?Set AVALON_UPDATES_VERCEL_PROJECT to the update feed project name.}"
  cd "$2"
  unset VERCEL_PROJECT_ID VERCEL_ORG_ID VERCEL_PROJECT_NAME
  vercel link --project "$AVALON_UPDATES_VERCEL_PROJECT" --scope questili --yes
  vercel deploy --prebuilt --prod --scope questili
  exit
fi

[[ $# -gt 0 ]] || usage
commit=$1
shift
print_only=0
build_only=0
first=0
previous=
platform=
rollback=
feed=expo
[[ -z ${AVALON_UPDATES_URL:-} ]] || feed=self
while [[ $# -gt 0 ]]; do
  case "$1" in
    --print-only) print_only=1; shift ;;
    --build-only) build_only=1; shift ;;
    --first) first=1; shift ;;
    --previous)
      [[ -n ${2:-} && $2 != --* ]] || usage
      previous=$2
      shift 2
      ;;
    --rollback-to-embedded)
      [[ ${2:-} =~ ^[a-zA-Z0-9_-]+$ ]] || usage
      rollback=$2
      shift 2
      ;;
    --feed)
      [[ ${2:-} == self || ${2:-} == expo ]] || usage
      feed=$2
      shift 2
      ;;
    --platform)
      [[ ${2:-} == ios || ${2:-} == android ]] || usage
      platform=$2
      shift 2
      ;;
    *) usage ;;
  esac
done

if [[ -n $rollback ]]; then
  [[ $feed == self && $build_only == 1 && $print_only == 0 && $first == 0 &&
    -n $platform && -n $previous && -f "$previous/.vercel/output/static/index.json" ]] ||
    die "Rollback requires --build-only, --platform and --previous pointing to the latest local prebuilt feed."
fi

if [[ $feed == self ]]; then
  : "${AVALON_UPDATES_URL:?Set AVALON_UPDATES_URL to the self-hosted manifest URL.}"
  [[ $build_only == 1 || $print_only == 1 ]] || die "Use --build-only, then deploy the printed directory separately."
  [[ $first == 0 || -z $previous ]] || usage
  [[ $build_only == 0 || ( $print_only == 0 && ( $first == 1 || -n $previous ) ) ]] ||
    die "For --build-only use --previous to preserve published updates, or --first for a new feed."
  case "$previous" in
    ""|http://*|https://*) ;;
    *) previous="$(cd "$previous" && pwd -P)" || die "Previous feed directory does not exist." ;;
  esac
  [[ -z ${EXPO_PUBLIC_OTLP_TRACES_TOKEN:-}${T3CODE_MOBILE_OTLP_TRACES_TOKEN:-} ]] ||
    die "Remove the mobile telemetry ingest token from the build and publishing environment."
  unset EXPO_TOKEN
else
  [[ $build_only == 0 && $first == 0 && -z $previous ]] || usage
  unset AVALON_UPDATES_URL
  : "${AVALON_EAS_PROJECT_ID:?Set AVALON_EAS_PROJECT_ID to the Expo project ID.}"
  : "${EXPO_TOKEN:?Export EXPO_TOKEN from your local credential store.}"
fi

check_checkout() {
  [[ $(git rev-parse HEAD) == "$commit" ]] || die "Check out the full commit SHA you want to publish."
  local dirty
  dirty=$(git status --porcelain --untracked-files=all)
  [[ -z $dirty ]] || die "Use a clean working tree to publish an update."
}
check_checkout

: "${AVALON_UPDATES_CODE_SIGNING_CERT:?Set AVALON_UPDATES_CODE_SIGNING_CERT to the certificate path.}"
: "${AVALON_UPDATES_PRIVATE_KEY:?Set AVALON_UPDATES_PRIVATE_KEY to the private key path.}"
[[ ${T3CODE_MOBILE_UPDATES_ENABLED:-} != 0 ]] || die "Updates are off: unset T3CODE_MOBILE_UPDATES_ENABLED or set it to 1."
[[ ${MOBILE_VERSION_POLICY:-fingerprint} == fingerprint ]] || die "Phone updates require the fingerprint runtime version policy."
[[ -z ${AVALON_LAST_BUILD_FINGERPRINT:-} || -n $platform ]] ||
  die "Use --platform ios or --platform android when comparing with that platform's last build."

[[ $AVALON_UPDATES_CODE_SIGNING_CERT == /* && -f $AVALON_UPDATES_CODE_SIGNING_CERT ]] ||
  die "Set AVALON_UPDATES_CODE_SIGNING_CERT to an absolute path to the signing certificate."
# Check the real path, including symlink targets, without reading the key.
key_path=$(node --input-type=module - <<'JS'
import { execFileSync } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { dirname } from "node:path";

try {
  const key = realpathSync(process.env.AVALON_UPDATES_PRIVATE_KEY);
  const roots = execFileSync("git", ["worktree", "list", "--porcelain", "-z"], { encoding: "utf8" })
    .split("\0").filter((entry) => entry.startsWith("worktree "))
    .map((entry) => entry.slice("worktree ".length));
  const commondir = execFileSync("git", ["rev-parse", "--git-common-dir"], { encoding: "utf8" }).trimEnd();
  const checkoutStats = [...roots, commondir].map((root) => statSync(root, { bigint: true, throwIfNoEntry: false }));
  if (!statSync(key).isFile()) process.exit(1);
  for (let path = dirname(key); ; path = dirname(path)) {
    const { dev, ino } = statSync(path, { bigint: true });
    if (checkoutStats.some((root) => root && root.dev === dev && root.ino === ino)) process.exit(1);
    if (path === dirname(path)) break;
  }
  process.stdout.write(key);
} catch {
  process.exit(1);
}
JS
) || die "AVALON_UPDATES_PRIVATE_KEY must name an existing file outside the repository."
unset AVALON_UPDATES_PRIVATE_KEY
certificate_path=$AVALON_UPDATES_CODE_SIGNING_CERT

export APP_VARIANT=production
export EXPO_PUBLIC_AVALON_BUILD_COMMIT=$commit
export AVALON_UPDATES_CHANNEL=${AVALON_UPDATES_CHANNEL:-production}
message=$(git show -s --format='%h %s' "$commit")

scratch=$(mktemp -d "${TMPDIR:-/tmp}/avalon-phone-update.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
if [[ -n $rollback ]]; then
  AVALON_UPDATES_PRIVATE_KEY="$key_path" node "$repo/ops/avalon/phone-update/rollback.ts" \
    "$scratch/deploy" "$previous" "$commit" "$platform" "$rollback"
  trap - EXIT
  printf 'Prebuilt output: %s\n' "$scratch/deploy"
  exit 0
fi

node scripts/avalon-brand.ts --target "$scratch/source"
check_checkout
cd "$scratch/source"
vp install --frozen-lockfile --prefer-offline --filter '@t3tools/mobile...'

export EXPO_NO_DOTENV=1
if [[ $feed == self ]]; then
  export EXPO_OFFLINE=1 EXPO_NO_TELEMETRY=1
fi
cd apps/mobile
# Expo's native config plugins expect a project-relative certificate path.
ln -s "$AVALON_UPDATES_CODE_SIGNING_CERT" phone-update-certificate.cer
export AVALON_UPDATES_CODE_SIGNING_CERT=phone-update-certificate.cer
printf 'Channel: %s\nRuntime version policy: fingerprint\n' "$AVALON_UPDATES_CHANNEL"
if [[ $feed == self ]]; then
  printf 'Feed: self-hosted\n'
else
  printf 'Project ID: %s\n' "$AVALON_EAS_PROJECT_ID"
fi
platforms=(ios android)
if [[ -n $platform ]]; then
  platforms=("$platform")
fi

runtimes=()
export_platforms=()
for target in "${platforms[@]}"; do
  resolved=$(./node_modules/.bin/expo-updates runtimeversion:resolve --platform "$target" --workflow managed)
  hash=$(node -e '
    const result = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    if (!result.runtimeVersion || !Array.isArray(result.fingerprintSources)) process.exit(1);
    console.log(result.runtimeVersion);
  ' <<< "$resolved") || die "Expo did not resolve a native fingerprint for $target."
  printf '%s fingerprint: %s\n' "$target" "$hash"
  runtimes+=("$target=$hash")
  export_platforms+=(--platform "$target")
  if [[ -n ${AVALON_LAST_BUILD_FINGERPRINT:-} && $AVALON_LAST_BUILD_FINGERPRINT != "$hash" ]]; then
    die "This change touches the native app, so phones need a new build; an over-the-air update would not reach them."
  fi
done
if [[ -z ${AVALON_LAST_BUILD_FINGERPRINT:-} ]]; then
  printf '%s\n' "No installed build fingerprint was supplied; compatibility was not checked."
fi

if [[ $feed == self ]]; then
  # Use only the installed CLI and keep the key out of the bundler and app config processes.
  expo=(npx --offline --no expo)
  if [[ $print_only == 1 ]]; then
    printf 'From apps/mobile in the branded copy:\n'
    printf '%q ' "${expo[@]}" export "${export_platforms[@]}"
    printf '%s\n' '--output-dir <scratch-export>, then sign and build the static feed (not run).'
    exit 0
  fi

  "${expo[@]}" config --type public --json > "$scratch/public-config.json"
  "${expo[@]}" export "${export_platforms[@]}" --output-dir "$scratch/export"
  "${expo[@]}" config --json | AVALON_UPDATES_PRIVATE_KEY="$key_path" \
    AVALON_UPDATES_CODE_SIGNING_CERT="$certificate_path" node "$repo/ops/avalon/phone-update/feed.ts" \
    "$scratch/deploy" "$scratch/export" "$previous" "$commit" "$scratch/public-config.json" "${runtimes[@]}"
  trap 'rm -rf -- "$scratch/source" "$scratch/export" "$scratch/public-config.json"' EXIT
  printf 'Prebuilt output: %s\n' "$scratch/deploy"
  exit 0
fi

# The branded copy has no Git metadata; keep the local build environment instead of using Expo cloud variables.
export EAS_NO_VCS=1 EAS_PROJECT_ROOT="$scratch/source" EAS_UPDATE_SKIP_ENVIRONMENT_CHECK=1
command=(npx --yes eas-cli@25.3.0 update --branch "$AVALON_UPDATES_CHANNEL" --message "$message")
if [[ -n $platform ]]; then
  command+=(--platform "$platform")
fi
if [[ $print_only == 1 ]]; then
  printf 'From apps/mobile in the branded copy:\n'
  printf '%q ' "${command[@]}"
  printf '%s\n' '--private-key-path "$AVALON_UPDATES_PRIVATE_KEY" --non-interactive'
else
  "${command[@]}" --private-key-path "$key_path" --non-interactive
fi
