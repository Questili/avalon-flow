#!/usr/bin/env bash
# A teammate gets one notice in their own chat. The Chief's two tasks share one wake.
# An unchanged pass repeats neither. Moving the teammate's due date gives one new notice.
source "$(dirname "$0")/lib.sh"
q() { kv db "$1" | tail -n +2 | tail -1; }
CHIEF="$(q "select agent_id from avalon_leads where domain = 'chief' limit 1")"
ARJUN="$(q "select person_id from avalon_people where display_name = 'Arjun Rao'")"
# Days after the instance's now (its clock may be ahead of the host's).
NOW_MS="$(now_ms)"
day() { node -e 'process.stdout.write(new Date(+process.argv[2]+(+process.argv[1])*86400000).toISOString().slice(0,10))' -- "$1" "$NOW_MS"; }
# Create the pair in one call so a pulse can't run between two agent turns.
due="$(day -1)"
kv tool chief record_create "{\"records\":[
  {\"title\":\"Invented poster $RUN\",\"owner\":\"Arjun Rao\",\"due\":\"$due\"},
  {\"title\":\"Invented brochure $RUN\",\"owner\":\"you\",\"due\":\"$due\"},
  {\"title\":\"Invented flyer $RUN\",\"owner\":\"you\",\"due\":\"$due\"}
]}" --as-turn-of owner >/dev/null
key() { q "select key from avalon_records where title = 'Invented $1 $RUN' and owner_id = '$2'"; }
his="$(key poster "$ARJUN")"
mine="$(key brochure "$CHIEF")"
also="$(key flyer "$CHIEF")"
[[ -n "$his" && -n "$mine" && -n "$also" ]] || fail "couldn't make the late tasks"
told() { q "select count(*) from avalon_pulse_told where fact_key like 'task_late:$1:%' and person_id = '$2'"; }
wakes_with() { q "select count(*) from avalon_events where agent_id = '$CHIEF' and dedupe_key like 'holders:%' and json like '%task_late:$1:%'"; }
notices() {
  q "select count(*) from avalon_messages m join avalon_chats c on c.chat_id = m.chat_id
    where c.direct_key = '$ARJUN:$CHIEF' and m.message_id like 'kin-holder-%'
    and m.body like '%$his Invented poster $RUN%was due%'"
}
# The pulse runs within seconds of a record change.
for _ in $(seq 1 60); do
  [[ "$(told "$his" "$ARJUN")" == 1 && "$(told "$also" "agent:$CHIEF")" == 1 ]] && break
  sleep 1
done
[[ "$(told "$his" "$ARJUN")" == 1 ]] || fail "Arjun's late $his wasn't told to him"
[[ "$(told "$mine" "agent:$CHIEF")" == 1 && "$(told "$also" "agent:$CHIEF")" == 1 ]] ||
  fail "the Chief's own late $mine and $also weren't told to it"
[[ "$(notices)" == 1 ]] || fail "$his didn't reach Arjun's chat once"
[[ "$(wakes_with "$his")" == 0 ]] || fail "Arjun's $his also woke the Chief"
[[ "$(q "select count(*) from avalon_events where agent_id = '$CHIEF' and dedupe_key like 'holders:%' and json like '%task_late:$mine:%' and json like '%task_late:$also:%'")" == 1 ]] ||
  fail "the Chief's two late tasks didn't come in one wake"

# A new late task of the owner's so the pulse runs again and inserts one fact: the three
# unchanged tasks are neither told nor woken twice.
kv tool chief record_create "{\"records\":[{\"title\":\"Invented canary $RUN\",\"owner\":\"me\",\"due\":\"$due\"}]}" --as-turn-of owner >/dev/null
canary="$(q "select key from avalon_records where title = 'Invented canary $RUN'")"
[[ -n "$canary" ]] || fail "couldn't make the canary late task"
for _ in $(seq 1 60); do
  [[ "$(q "select count(*) from avalon_pulse_facts where fact_key like 'task_late:$canary:%'")" == 1 ]] && break
  sleep 1
done
[[ "$(q "select count(*) from avalon_pulse_facts where fact_key like 'task_late:$canary:%'")" == 1 ]] || fail "the pulse didn't run after the change"
for one in "$his:$ARJUN" "$mine:agent:$CHIEF" "$also:agent:$CHIEF"; do
  [[ "$(told "${one%%:*}" "${one#*:}")" == 1 ]] || fail "${one%%:*} was told again on the next pass"
done
[[ "$(notices)" == 1 ]] || fail "Arjun got a second notice for unchanged $his"
for key in "$mine" "$also"; do
  [[ "$(wakes_with "$key")" == 1 ]] || fail "$key woke the Chief again on the next pass"
done

# Its due day moves: a new fact, told once more.
kv tool chief record_update "{\"key\":\"$his\",\"due\":\"$(day -2)\"}" --as-turn-of owner >/dev/null
for _ in $(seq 1 60); do
  [[ "$(told "$his" "$ARJUN")" == 2 ]] && break
  sleep 1
done
[[ "$(told "$his" "$ARJUN")" == 2 ]] || fail "moving $his's due day didn't tell Arjun again"
[[ "$(notices)" == 2 ]] || fail "moving $his's due day didn't give Arjun exactly one more notice"
[[ "$(wakes_with "$his")" == 0 ]] || fail "moving Arjun's due day woke the Chief"
pass "$his reached Arjun's chat once; $mine and $also in one Chief wake; no repeats; one more notice when $his moved"
