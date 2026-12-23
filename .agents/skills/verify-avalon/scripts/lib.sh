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
# The same on the company's own clock, "2026-12-23T12:43": what a Space's date and time fields hold.
now_local() {
  local line re='^clock: [A-Za-z]+ ([0-9]{4}-[0-9]{2}-[0-9]{2}) ([0-9]{2}:[0-9]{2}) '
  line="$(kv clock show)" || exit 1
  [[ "$line" =~ $re ]] || fail "couldn't read the company's time in \`kv clock show\`: \"$line\""
  printf '%sT%s' "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}"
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
# The stored id of a seeded person or agent, by the name `kv people` lists first.
id_of() {
  local id
  id="$(kv people | awk -F'\t' -v who="$1" '$1 == who { print $3 }')"
  [[ -n "$id" ]] || fail "no seeded $1"
  printf '%s' "$id"
}
# One write on Spaces as a person: `act owner '[{"do":"add",…}]'` prints the host's whole answer.
# A refusal is an answer too ("_tag":"refused" with its words), so callers check what they need.
act() {
  local input
  input="$(jq -nc --arg id "$SCRIPT-$RUN-$RANDOM$RANDOM" --argjson commands "$2" '{requestId:$id,commands:$commands}')" ||
    fail "not a list of commands: $2"
  kv as "$1" rpc avalon.engine.act "$input" 2>&1
}
# The same, but it has to be saved: prints the first record's id.
acted() {
  local said
  said="$(act "$1" "$2")"
  jq -er 'select(._tag == "done") | .wrote[0].id' <<<"$said" 2>/dev/null || fail "$1 couldn't save $2: $said"
}
added() { acted "$1" "$(jq -nc --arg kind "$2" --argjson with "$3" '[{do:"add",kind:$kind,with:$with}]')"; }
# A record as a person's own page gives it, or a failure when they can't open it.
record() {
  local got
  got="$(kv as "$1" rpc avalon.engine.page "{\"space\":\"$2\",\"record\":\"$3\"}" 2>&1)" ||
    fail "$1 can't open $3: $got"
  printf '%s' "$got"
}
# They ask for it by name and get the words of a record that isn't there.
cant_open() {
  local got
  got="$(kv as "$1" rpc avalon.engine.page "{\"space\":\"$2\",\"record\":\"$3\"}" 2>&1 || true)"
  jq -e '.record | has("row") | not' >/dev/null 2>&1 <<<"$got" || [[ "$got" == *"avalon-verify:"* ]] ||
    fail "$1 opened $3: $got"
}
found_by() { kv as "$1" rpc avalon.engine.search "$(jq -nc --arg text "$2" '{text:$text}')" 2>&1; }
# Gives a seeded person a role in a Space, or takes it: `role zoya clients sales true`.
role() {
  local read
  read="$(kv as owner rpc avalon.engine.spaces '{}' | jq -c --arg space "$2" '[.spaces[] | select(.space == $space) | {space, version}]')"
  kv as owner rpc avalon.engine.setRoles "$(jq -nc --argjson read "$read" --arg space "$2" --arg role "$3" \
    --arg person "$(id_of "$1")" --argjson has "$4" '{read:$read,changes:[{$space,$role,$person,$has}]}')" >/dev/null ||
    fail "couldn't set $1's $3 role in $2"
}
# One agent turn that calls space_do with these commands; the rest are `kv tool` flags.
agent_does() {
  local agent="$1" commands="$2"
  shift 2
  kv tool "$agent" space_do "$(jq -nc --argjson commands "$commands" '{commands:$commands}')" --raw "$@" 2>&1 || true
}
# The company's day by the instance's clock, $1 days from now.
day() {
  local now
  now="$(now_local)" || exit 1
  node -e 'process.stdout.write(new Date(Date.parse(process.argv[2]) + process.argv[1] * 864e5).toISOString().slice(0, 10))' -- "$1" "${now%T*}"
}
# Tries a check until it holds, for up to twenty seconds, or `--for <s>`: `eventually is_paid || fail "…"`.
eventually() {
  local end=$((SECONDS + 20))
  if [[ "$1" == --for ]]; then
    end=$((SECONDS + $2))
    shift 2
  fi
  until "$@" >/dev/null 2>&1; do
    ((SECONDS < end)) || return 1
    sleep 0.5
  done
}
# The same write has to be refused in words that hold $3; $4 says what went wrong if it wasn't.
# (Pass JSON as a plain argument like this: bash 3.2 on macOS splits braces inside "$(act … "{…}")".)
refused() {
  local said
  said="$(act "$1" "$2")"
  jq -e '._tag == "refused"' >/dev/null 2>&1 <<<"$said" || [[ "$said" == *"avalon-verify:"* ]] || fail "$4: $said"
  expect_in "$said" "$3" "$4, or not in these words: $said"
}
# What a person's bell says now, a line each: "<record> · <what it is for> · <what happened>".
bell() { kv as "$1" rpc avalon.bell.list '{}' | jq -r '.items[] | "\(.title) · \(.line)"'; }
# How many of those lines hold both $2 and $3.
in_bell() { bell "$1" | awk -v a="$2" -v b="$3" 'index($0, a) && index($0, b)' | wc -l | tr -d ' '; }
# No line of the app's own in any chat names it.
in_no_chat() { expect_no_row "select body from avalon_messages where author_kind = 'system' and body like '%$1%'" "a chat says it too"; }
# Whether a person's open page has this, names of buttons and fields included, which `web wait` can't see.
on_page() { contains "$(kv as "$1" web snapshot --full)" "$2"; }
off_page() {
  local page
  page="$(kv as "$1" web snapshot --full)"
  [[ -n "$page" ]] && ! contains "$page" "$2"
}
