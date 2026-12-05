#!/usr/bin/env bash
set -euo pipefail

die() { printf '%s\n' "$*" >&2; exit 1; }

usage() {
  die "Usage: $0 <full commit SHA> [--print-only] [--platform ios|android]"
}

[[ $# -gt 0 ]] || usage
commit=$1
shift
print_only=0
platform=
while [[ $# -gt 0 ]]; do
  case "$1" in
    --print-only) print_only=1; shift ;;
    --platform)
      [[ ${2:-} == ios || ${2:-} == android ]] || usage
      platform=$2
      shift 2
      ;;
    *) usage ;;
  esac
done

cd "$(dirname "$0")"
repo=$(git rev-parse --show-toplevel)
cd "$repo"
check_checkout() {
  [[ $(git rev-parse HEAD) == "$commit" ]] || die "Check out the full commit SHA you want to publish."
  local dirty
  dirty=$(git status --porcelain --untracked-files=all)
  [[ -z $dirty ]] || die "Use a clean working tree to publish an update."
}
check_checkout

: "${KIN_EAS_PROJECT_ID:?Set KIN_EAS_PROJECT_ID to the Expo project ID.}"
: "${KIN_UPDATES_CODE_SIGNING_CERT:?Set KIN_UPDATES_CODE_SIGNING_CERT to the certificate path.}"
: "${KIN_UPDATES_PRIVATE_KEY:?Set KIN_UPDATES_PRIVATE_KEY to the private key path.}"
: "${EXPO_TOKEN:?Export EXPO_TOKEN from your local credential store.}"
[[ ${T3CODE_MOBILE_UPDATES_ENABLED:-} != 0 ]] || die "Updates are off: unset T3CODE_MOBILE_UPDATES_ENABLED or set it to 1."
[[ ${MOBILE_VERSION_POLICY:-fingerprint} == fingerprint ]] || die "Phone updates require the fingerprint runtime version policy."
[[ -z ${KIN_LAST_BUILD_FINGERPRINT:-} || -n $platform ]] ||
  die "Use --platform ios or --platform android when comparing with that platform's last build."

[[ $KIN_UPDATES_CODE_SIGNING_CERT == /* && -f $KIN_UPDATES_CODE_SIGNING_CERT ]] ||
  die "Set KIN_UPDATES_CODE_SIGNING_CERT to an absolute path to the signing certificate."
# Check the real path, including symlink targets, without reading the key.
key_path=$(node --input-type=module - <<'JS'
import { execFileSync } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { dirname } from "node:path";

try {
  const key = realpathSync(process.env.KIN_UPDATES_PRIVATE_KEY);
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
) || die "KIN_UPDATES_PRIVATE_KEY must name an existing file outside the repository."
export KIN_UPDATES_PRIVATE_KEY=$key_path

export APP_VARIANT=production
export KIN_UPDATES_CHANNEL=${KIN_UPDATES_CHANNEL:-production}
message=$(git show -s --format='%h %s' "$commit")

scratch=$(mktemp -d "${TMPDIR:-/tmp}/kin-phone-update.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
node scripts/kin-brand.ts --target "$scratch/source"
check_checkout
cd "$scratch/source"
vp install --frozen-lockfile --prefer-offline --filter '@t3tools/mobile...'

export EXPO_NO_DOTENV=1
cd apps/mobile
# Expo's native config plugins expect a project-relative certificate path.
ln -s "$KIN_UPDATES_CODE_SIGNING_CERT" phone-update-certificate.cer
export KIN_UPDATES_CODE_SIGNING_CERT=phone-update-certificate.cer
printf 'Channel: %s\nRuntime version policy: fingerprint\nProject ID: %s\n' \
  "$KIN_UPDATES_CHANNEL" "$KIN_EAS_PROJECT_ID"
platforms=(ios android)
if [[ -n $platform ]]; then
  platforms=("$platform")
fi

for target in "${platforms[@]}"; do
  resolved=$(./node_modules/.bin/expo-updates runtimeversion:resolve --platform "$target" --workflow managed)
  hash=$(node -e '
    const result = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    if (!result.runtimeVersion || !Array.isArray(result.fingerprintSources)) process.exit(1);
    console.log(result.runtimeVersion);
  ' <<< "$resolved") || die "Expo did not resolve a native fingerprint for $target."
  printf '%s fingerprint: %s\n' "$target" "$hash"
  if [[ -n ${KIN_LAST_BUILD_FINGERPRINT:-} && $KIN_LAST_BUILD_FINGERPRINT != "$hash" ]]; then
    die "This change touches the native app, so phones need a new build; an over-the-air update would not reach them."
  fi
done
if [[ -z ${KIN_LAST_BUILD_FINGERPRINT:-} ]]; then
  printf '%s\n' "No installed build fingerprint was supplied; compatibility was not checked."
fi

# The branded copy has no Git metadata; keep the local build environment instead of using Expo cloud variables.
export EAS_NO_VCS=1 EAS_PROJECT_ROOT="$scratch/source" EAS_UPDATE_SKIP_ENVIRONMENT_CHECK=1
command=(npx --yes eas-cli@25.3.0 update --branch "$KIN_UPDATES_CHANNEL" --message "$message")
if [[ -n $platform ]]; then
  command+=(--platform "$platform")
fi
if [[ $print_only == 1 ]]; then
  printf 'From apps/mobile in the branded copy:\n'
  printf '%q ' "${command[@]}"
  printf '%s\n' '--private-key-path "$KIN_UPDATES_PRIVATE_KEY" --non-interactive'
else
  "${command[@]}" --private-key-path "$KIN_UPDATES_PRIVATE_KEY" --non-interactive
fi
