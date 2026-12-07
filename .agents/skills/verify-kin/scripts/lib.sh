# Sourced by the lifecycle scripts: the driver, a run token, and plain assertions.
set -euo pipefail
ROOT="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
SCRIPT="$(basename "$0" .sh)"
# Unique per run, so a script can run again on the same instance.
RUN="$(node -e 'process.stdout.write(Date.now().toString(36).slice(-6))')"
kv() { node "$ROOT/scripts/kin-verify.ts" "$@"; }
fail() {
  echo "FAIL $SCRIPT: $*" >&2
  exit 1
}
pass() { echo "ok   $SCRIPT: $*"; }
contains() { [[ "$1" == *"$2"* ]]; }
expect_in() {
  local allow_empty=0
  if [[ "${1:-}" == "--allow-empty" ]]; then
    allow_empty=1
    shift
  fi
  [[ "$allow_empty" == 1 || -n "$1" ]] || fail "$3 (empty text to inspect)"
  [[ -n "$2" ]] || fail "$3 (nothing to look for: a quoting slip?)"
  contains "$1" "$2" || fail "$3 (expected \"$2\")"
}
expect_not_in() {
  local allow_empty=0
  if [[ "${1:-}" == "--allow-empty" ]]; then
    allow_empty=1
    shift
  fi
  [[ "$allow_empty" == 1 || -n "$1" ]] || fail "$3 (empty text to inspect)"
  [[ -n "$2" ]] || fail "$3 (nothing to look for: a quoting slip?)"
  contains "$1" "$2" && fail "$3 (found \"$2\")" || true
}
sent_count() { kv mail sent | head -1 | cut -d' ' -f1; }
# The widget id of the newest card whose content mentions $1.
card_id() { kv db "select widget_id from kin_widgets where state_json like '%$1%' order by updated_at desc limit 1" | tail -1; }
card_revision() { kv db "select revision from kin_widgets where widget_id = '$1'" | tail -1; }
# A product gap this script knows about: reported on stderr, not a pass and not a failure.
known() { echo "KNOWN GAP $SCRIPT: $*" >&2; }
# Read-only database assertions: the query returns at least one row, or none.
rows() { kv db "$1" | tail -n +2; }
expect_row() { [[ -n "$(rows "$1")" ]] || fail "$2 (no row for: $1)"; }
expect_no_row() { local got; got="$(rows "$1")"; [[ -z "$got" ]] || fail "$2 (found: ${got%%$'\n'*})"; }
# Saves a command's output as evidence under `verify`'s folder for this scenario, and prints it.
keep() {
  local name="$1"; shift
  local out; out="$("$@")"
  [[ -n "${KV_SCENARIO_EVIDENCE:-}" ]] && printf '%s\n' "$out" >"$KV_SCENARIO_EVIDENCE/$name"
  printf '%s\n' "$out"
}
# Waits for the server to settle a batch (news waits a minute): moves the instance's clock on.
flush_news() { kv clock advance "${1:-2m}" >/dev/null; }
