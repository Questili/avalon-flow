# Sourced by the lifecycle scripts: the driver, a run token, and plain assertions.
set -euo pipefail
ROOT="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
SCRIPT="$(basename "$0" .sh)"
# Unique per run, so a script can run again on the same instance.
RUN="$(node -e 'process.stdout.write(Date.now().toString(36).slice(-6))')"
kv() { node "$ROOT/scripts/avalon-verify.ts" "$@"; }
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
card_id() { kv db "select widget_id from avalon_widgets where state_json like '%$1%' order by updated_at desc limit 1" | tail -1; }
card_revision() { kv db "select revision from avalon_widgets where widget_id = '$1'" | tail -1; }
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
# The instance's clock, which `kv clock` moves ahead of the host's. Each stops the script with the
# line it couldn't read, so a changed `clock show` can't pass on as an empty time.
now_iso() {
  local line re=' ([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2})Z UTC '
  line="$(kv clock show)" || exit 1
  [[ "$line" =~ $re ]] || fail "couldn't read the UTC time in \`kv clock show\`: \"$line\""
  printf '%sZ' "${BASH_REMATCH[1]}"
}
clock_moved_minutes() {
  local line re='moved \+([0-9]+)m'
  line="$(kv clock show)" || exit 1
  [[ "$line" =~ $re ]] || fail "couldn't read how far the clock moved in \`kv clock show\`: \"$line\""
  printf '%s' "${BASH_REMATCH[1]}"
}
# The instance's now in milliseconds: the host's plus the whole minutes `kv clock` moved it.
now_ms() {
  local moved
  moved="$(clock_moved_minutes)" || exit 1
  # Node, not `date +%s%3N`: BSD date (macOS) prints a literal "3N".
  echo $(($(node -e 'process.stdout.write(String(Date.now()))') + moved * 60000))
}
# A zone whose wall clock reads hour $1 at the instance's now (Etc/GMT-N is UTC+N).
zone_at() {
  local now
  now="$(now_iso)" || exit 1
  node -e 'const h=new Date(process.argv[2]).getUTCHours();let n=((+process.argv[1]-h)%24+24)%24;if(n>14)n-=24;process.stdout.write(n===0?"Etc/GMT":`Etc/GMT${n>0?"-":"+"}${Math.abs(n)}`)' "$1" "$now"
}
# Waits for the server to settle a batch (news waits a minute): moves the instance's clock on.
flush_news() { kv clock advance "${1:-2m}" >/dev/null; }
