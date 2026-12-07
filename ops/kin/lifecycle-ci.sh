#!/usr/bin/env bash
set -euo pipefail

list_only=0
if [[ ${1:-} == --list ]]; then list_only=1; shift; fi
if [[ $# != 3 || ! $1 =~ ^[1-9][0-9]?$ || ! $2 =~ ^[1-9][0-9]?$ ]] || (( $1 > $2 )); then
  echo "Usage: $0 [--list] <shard number> <shard count> <isolated instance name>" >&2
  exit 1
fi
shard=$1
count=$2
instance=$3
suite=${KIN_LIFECYCLE_SUITE:-all}
case "$suite" in
  all|quick|slow) ;;
  *) echo "Unknown lifecycle suite: $suite" >&2; exit 1 ;;
esac
root="$(cd "$(dirname "$0")/../.." && pwd)"
runner="$root/.agents/skills/verify-kin/scripts/run-all.sh"

list=$(bash "$runner" --list)
selected=()
i=0
while IFS= read -r name; do
  [[ -n $name ]] || continue
  # This case alone waited over ten minutes in the local rehearsal.
  case "$suite" in
    quick) [[ $name != told-once-quiet-hours ]] || continue ;;
    slow) [[ $name == told-once-quiet-hours ]] || continue ;;
  esac
  if (( i % count == shard - 1 )); then selected+=("$name"); fi
  i=$((i + 1))
done <<< "$list"
if (( ${#selected[@]} == 0 )); then
  echo "Lifecycle shard $shard/$count has no scripts." >&2
  exit 1
fi
if (( list_only )); then
  printf '%s\n' "${selected[@]}"
else
  exec env KIN_VERIFY_HEADLESS=1 KIN_VERIFY_REAL_MODELS=0 bash "$runner" --instance "$instance" "${selected[@]}"
fi
