#!/usr/bin/env bash
# Marks a company's data as an earlier copy before the server starts on it, so the server can say what
# is gone and every phone drops it. Anything that puts an older database back calls this first:
#
#   went-back.sh <userdata> <database put back> <restore|update|litestream|bring-back|move> [database it replaced]
#
# Give the replaced database while it still exists: the server looks there for what was written since.
# A database put back earlier and never started counts for nothing: the one it replaced is looked at.
# After a move the copy is everything there was, and nobody is told that anything is gone.

mark_went_back() (
  set -euo pipefail
  umask 077
  local userdata="$1" copy="$2" road="$3" replaced="${4:-}" lost=after_copy id at tmp
  local unstarted="${5:-$userdata/avalon-went-back.json}"
  [[ "$road" =~ ^(restore|update|litestream|bring-back|move)$ ]] || { echo "went-back.sh: unknown road $road" >&2; exit 2; }
  [ -d "$userdata" ] && [ -f "$copy" ] || { echo "went-back.sh: no data at $userdata or no database at $copy" >&2; exit 1; }
  if [ "$road" = move ]; then lost=nothing; fi
  # The last minute the copy's server was alive. A copy too old to say leaves it to the server.
  at="$(sqlite3 -readonly "$copy" 'SELECT MAX(last_alive_at) FROM avalon_org_state;' 2>/dev/null || true)"
  [[ "$at" =~ ^[0-9]+$ ]] || at=null
  if [ -f "$unstarted" ]; then replaced="$(sed -n 's/.*"replaced":"\([^"]*\)".*/\1/p' "$unstarted")"; fi
  if [ -z "$replaced" ] || [[ "$replaced" =~ [\"\\[:cntrl:]] ]]; then replaced=null; else replaced="\"$replaced\""; fi
  id="$(cat /proc/sys/kernel/random/uuid 2>/dev/null || uuidgen)"
  tmp="$(mktemp "$userdata/.avalon-went-back.XXXXXX")"
  printf '{"history":"%s","road":"%s","lost":"%s","copyAt":%s,"putBackAt":%s000,"replaced":%s}\n' \
    "$id" "$road" "$lost" "$at" "$(date +%s)" "$replaced" >"$tmp"
  mv -f "$tmp" "$userdata/avalon-went-back.json"
)

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  if [ "$#" -lt 3 ] || [ "$#" -gt 4 ]; then sed -n '3,6p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; fi
  mark_went_back "$@"
fi
