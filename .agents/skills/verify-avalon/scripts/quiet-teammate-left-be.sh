#!/usr/bin/env bash
# Arjun stops reading. Two reminders about his task reach him on two days, then no more; Rhea, who
# gave it to him, is told once, with what she can do. The task keeps its date and stays late. Once
# he reads again, the next reminder comes.
source "$(dirname "$0")/lib.sh"
ARJUN="$(id_of arjun)"
RHEA="$(id_of owner)"
TITLE="Invented stall plan $RUN"
count() { rows "$1" | tail -1; }
is() { [[ "$("${@:2}")" == "$1" ]]; }
# Every reminder of this task he got, in his bell or on a morning page.
reminded() { count "select count(distinct fact_key) from avalon_pulse_told where person_id = '$ARJUN' and fact_key like 'space_wait:$task:%'"; }
owner_told() { count "select count(*) from avalon_messages m join avalon_chat_members c on c.chat_id = m.chat_id where c.person_id = '$RHEA' and m.body like '%read the last two reminders about%$TITLE%'"; }
# They open their notifications, as the bell does: everything up to the newest shown is read.
reads() {
  local newest
  newest="$(kv as "$1" rpc avalon.bell.list '{}' | jq '[.items[].seq] | max // 0')"
  kv as "$1" rpc avalon.bell.read "{\"upTo\":$newest}" >/dev/null
}
# A later pass has run once this other late task, Zoya's, is told to her.
passed() {
  local canary
  canary="$(added owner tasks "{\"what\":\"Invented canary $RUN $RANDOM\",\"owner\":\"$(id_of zoya)\",\"due\":\"$(day -1)\"}")"
  reads zoya
  kv clock advance 2m >/dev/null
  eventually --for 90 is 1 count "select count(*) > 0 from avalon_pulse_told where fact_key like 'space_wait:$canary:%'" ||
    fail "no pass ran after the clock moved"
}

kv clock set "mon 10:00" >/dev/null
reads arjun
due="$(day 1)"
task="$(added owner tasks "{\"what\":\"$TITLE\",\"owner\":\"$ARJUN\",\"due\":\"$due\"}")"
eventually --for 90 is 1 reminded || fail "$task wasn't told to Arjun the day before"
kv clock set "tue 10:00" >/dev/null
eventually --for 90 is 2 reminded || fail "$task wasn't told to Arjun on its day"
is 0 owner_told || fail "Rhea heard before Arjun had a day with the second"

kv clock set "wed 10:00" >/dev/null
eventually --for 90 is 1 owner_told || fail "Rhea wasn't told that Arjun isn't reading"
is 2 reminded || fail "$task went to Arjun a third time"
said="$(rows "select body from avalon_messages where body like '%read the last two reminders about%$TITLE%'")"
expect_in "$said" "give it to someone else, set a new date or drop it" "the notice doesn't say what Rhea can do"
kv clock set "thu 10:00" >/dev/null
passed
is 2 reminded || fail "$task went to Arjun again on Thursday"
is 1 owner_told || fail "Rhea was told $(owner_told) times"
expect_in "$(record owner tasks "$task")" "$due" "$task lost its date"

reads arjun
kv as arjun web open chat:chief >/dev/null
kv as arjun web wait "Chief of staff" >/dev/null
kv clock advance 2m >/dev/null
eventually --for 90 is 3 reminded || fail "Arjun is back, and $task's late reminder didn't come"
pass "two reminders of $task reached Arjun, Rhea was told once and its date stands; read again, the next one came"
