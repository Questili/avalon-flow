#!/usr/bin/env bash
# Run on an isolated lifecycle instance. Uses the scripted agent; never a real provider.
source "$(dirname "$0")/lib.sh"

instance="${AVALON_VERIFY_INSTANCE:-default}"
script="$ROOT/.t3/avalon-verify/$instance/verify/turns/retry-$RUN.json"
owner() { kv as owner "$@"; }
member() { kv as zoya "$@"; }
capture() {
  if [[ -n "${RETRY_PROOF_DIR:-}" ]]; then
    "$1" web screenshot "$RETRY_PROOF_DIR/$2.png" --width "$3" >/dev/null
  fi
}
agent="$(kv people | awk -F '\t' '$1 == "chief" { print $3 }')"
teammate="$(kv people | awk -F '\t' '$1 == "zoya" { print $3 }')"
chat="$(owner rpc avalon.groups.create "{\"title\":\"Retry room $RUN\",\"agentIds\":[\"$agent\"],\"personIds\":[\"$teammate\"]}" | jq -er .chatId)"
mkdir -p "$(dirname "$script")"
printf '%s\n' '{"fail":true}' > "$script"
words="[kv:retry-$RUN] Check the sample report"
notice="It won't try again on its own."
owner web open "$chat" >/dev/null
member web open "$chat" >/dev/null
owner web type "$words" --enter >/dev/null
owner web wait "Trying again in a moment." --timeout 65 >/dev/null
kv clock advance 2m >/dev/null
owner web wait "Trying once more in about 15 minutes." --timeout 135 >/dev/null
kv clock advance 16m >/dev/null
owner web wait "$notice" --timeout 90 >/dev/null
member web wait "$notice" >/dev/null
capture owner owner-gave-up 1150
capture member member-gave-up 390

printf '%s\n' '{"reply":"Done."}' > "$script"
owner web click --name "Try again" --role button >/dev/null
owner web wait "Done." --timeout 60 >/dev/null
member web wait "Done." >/dev/null
owner_snapshot="$(owner web snapshot)"
member_snapshot="$(member web snapshot)"
expect_not_in "$owner_snapshot" "$notice" "sender still sees give-up after the reply"
expect_not_in "$member_snapshot" "$notice" "connected teammate still sees give-up after the reply"
for person in owner member; do
  "$person" web open "$chat" >/dev/null
  "$person" web wait "Done." >/dev/null
  expect_not_in "$("$person" web snapshot)" "$notice" "give-up returned on reconnect"
done
capture owner owner-retried 1150
capture member member-retried 390
count="$(kv db "SELECT COUNT(*) FROM avalon_messages WHERE chat_id = '$chat' AND author_kind = 'human'" | tail -1)"
[[ "$count" == 1 ]] || fail "Retry added a second human message"
pass "one original message; both people see the reply and no give-up line, live and after reconnect"
