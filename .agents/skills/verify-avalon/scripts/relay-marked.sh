#!/usr/bin/env bash
# A relay reads as the person's, carried by the agent: Rhea's question in Zoya's chat says
# "Sent by Rhea Kapoor" with "via Chief of staff", and Zoya's phone shows "Rhea, via Chief of
# staff". Zoya's answer comes back to Rhea the same way. A task's key in either reads as its name,
# and Arjun sees neither.
source "$(dirname "$0")/lib.sh"
q() { kv db "$1" | tail -n +2 | tail -1; }
# The message's own article on <person>'s open page: the chat list's preview holds the same words.
article() {
  local line
  for _ in $(seq 1 20); do
    line="$(kv as "$1" web snapshot | grep -F "article" | grep -F "$2" || true)"
    [[ -n "$line" ]] && break
    sleep 1
  done
  echo "$line"
}
ZOYA="$(q "select person_id from avalon_people where display_name = 'Zoya Sheikh'")"
# Past the ten minutes in which a line to someone who just wrote answers them (a run before this).
kv clock advance 11m >/dev/null
# Midday for both, so neither's quiet hours silence what this checks.
COMPANY="$(q "select time_zone from avalon_trigger_settings limit 1")"
NOON="$(zone_at 12)"
kv as owner rpc avalon.triggers.setTimeZone "{\"chosen\":true,\"timeZone\":\"$NOON\"}" >/dev/null
kv as owner rpc avalon.people.updateProfile "{\"personId\":\"$ZOYA\",\"timeZone\":\"$NOON\"}" >/dev/null
kv as zoya rpc avalon.push.registerDevice "{\"token\":\"$(printf 'c%.0s' {1..64})\",\"platform\":\"ios\",\"apsEnvironment\":\"development\"}" >/dev/null
kv as owner rpc avalon.push.registerDevice "{\"token\":\"$(printf 'd%.0s' {1..64})\",\"platform\":\"ios\",\"apsEnvironment\":\"development\"}" >/dev/null

# Neither is reading the chat it lands in, which would hold back its push.
kv as zoya web open files >/dev/null
kv as owner web open files >/dev/null

TITLE="$(record owner tasks tasks:3 | jq -er .about.row.title)"
ASK="Proof m$RUN: can tasks:3 move to Thursday?"
out="$(kv tool chief avalon_relay "{\"to\":\"Zoya Sheikh\",\"text\":\"$ASK\"}" --as-turn-of owner)"
expect_in "$out" "avalon_relay: ok" "the relay was refused: $out"
relay="$(q "select relay_json from avalon_messages where body like 'Proof m$RUN:%'")"
expect_in "$relay" '"personId":"kin-default-owner"' "the relay doesn't say Rhea sent it: $relay"
kv as zoya web open chat:chief >/dev/null
seen="$(article zoya "Proof m$RUN: can $TITLE move to Thursday?")"
[[ -n "$seen" ]] || fail "the relay never showed in Zoya's chat with tasks:3 named \"$TITLE\""
expect_in "$seen" "Sent by Rhea Kapoor" "Zoya's chat doesn't say Rhea sent it"
# In a 1:1 chat with Chief of staff the chat header already names the agent; push alerts still carry "via Chief of staff".
for _ in $(seq 1 20); do contains "$(kv push sent)" "Rhea, via Chief of staff: Proof m$RUN" && break; sleep 1; done
expect_in "$(kv push sent)" "Rhea, via Chief of staff: Proof m$RUN" "Zoya's push doesn't name Rhea"

ANSWER="Proof a$RUN: yes, tasks:3 goes out Wednesday."
out="$(kv tool chief avalon_relay "{\"to\":\"Rhea Kapoor\",\"text\":\"$ANSWER\"}" --as-turn-of zoya --say "Tell Rhea it goes out Wednesday.")"
expect_in "$out" "avalon_relay: ok" "Zoya's answer was refused: $out"
back="$(q "select relay_json from avalon_messages where body like '%Proof a$RUN:%' and author_kind = 'agent'")"
expect_in "$back" "\"personId\":\"$ZOYA\"" "the answer in Rhea's chat doesn't say Zoya sent it: $back"
kv as owner web open chat:chief >/dev/null
seen="$(article owner "Proof a$RUN: yes, $TITLE goes out Wednesday.")"
[[ -n "$seen" ]] || fail "Zoya's answer never showed in Rhea's chat"
expect_in "$seen" "Sent by Zoya Sheikh" "Rhea's chat doesn't say Zoya sent it"
for _ in $(seq 1 20); do contains "$(kv push sent)" "Zoya, via Chief of staff" && break; sleep 1; done
expect_in "$(kv push sent)" "Zoya, via Chief of staff" "Rhea's push doesn't name Zoya"
kv as arjun web open chat:chief >/dev/null
expect_not_in "$(kv as arjun web snapshot --full)" "$RUN" "Arjun's chats show what Rhea and Zoya said"
kv as owner rpc avalon.triggers.setTimeZone "{\"chosen\":true,\"timeZone\":\"${COMPANY:-Asia/Kolkata}\"}" >/dev/null
kv as owner rpc avalon.people.updateProfile "{\"personId\":\"$ZOYA\",\"timeZone\":\"Asia/Kolkata\"}" >/dev/null
pass "Rhea's question reads as hers in Zoya's chat and push, and Zoya's answer as hers in Rhea's; tasks:3 reads as \"$TITLE\" and Arjun sees neither"
