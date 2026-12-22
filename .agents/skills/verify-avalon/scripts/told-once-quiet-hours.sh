#!/usr/bin/env bash
# An unchanged or handled fact starts no check-in. A changed or reopened fact is news.
# In quiet hours the check-in runs and the relay posts once, with a quiet push.
source "$(dirname "$0")/lib.sh"
move_clock() {
  local clock
  clock="$(kv clock "$@")"
  [[ "$clock" =~ moved\ \+([0-9]+)m ]] || fail "couldn't read the instance clock: $clock"
  offset_ms=$((BASH_REMATCH[1] * 60000))
}
now_ms() { echo "$(( $(date +%s) * 1000 + offset_ms ))"; }
# A zone whose wall clock reads `$1` o'clock now: Etc/GMT-N is UTC+N.
zone_at() { node -e 'const h=new Date(+process.argv[2]).getUTCHours();let n=((+process.argv[1]-h)%24+24)%24;if(n>14)n-=24;process.stdout.write(n===0?"Etc/GMT":`Etc/GMT${n>0?"-":"+"}${Math.abs(n)}`)' "$1" "$(now_ms)"; }
# HH:MM on that zone's clock, seven minutes on: a new check-in's window opens five minutes before.
soon() { node -e 'const d=new Date(+process.argv[2]+7*60000);process.stdout.write(new Intl.DateTimeFormat("en-GB",{timeZone:process.argv[1],hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(d))' "$1" "$(now_ms)"; }
q() { kv db "$1" | tail -n +2 | tail -1; }
checkin() {
  local title="$1" at="${3:-$(soon "$2")}"
  kv as owner rpc avalon.checkIns.save "{\"agentId\":\"$CHIEF\",\"title\":\"$title\",\"what\":\"Look over what needs attention.\",\"at\":\"$at\",\"days\":[0,1,2,3,4,5,6]}" |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).checkIns.find(c=>c.title===process.argv[1])?.scheduleId??""))' "$title"
}
# Waits until the slot has run (T3's last run is set, up to four minutes), then for Avalon's sink.
ran() {
  move_clock advance 2m
  for _ in $(seq 1 240); do
    [[ "$(q "select count(*) from scheduled_tasks t join avalon_schedules s on s.task_id = t.task_id where s.schedule_id = '$1' and t.last_run_at is not null")" == 1 ]] && sleep 8 && return 0
    sleep 1
  done
  fail "check-in $1 never ran"
}
event_of() { q "select event_id from avalon_events where dedupe_key like 'checkin:$1:%' limit 1"; }
told_by() { kv db "select fact_key from avalon_pulse_told where event_id = '$1' order by fact_key" | tail -n +2; }

CHIEF="$(q "select agent_id from avalon_leads where domain = 'chief' limit 1")"
OWNER_CHAT="$(q "select owner_chat_id from avalon_leads where domain = 'chief' limit 1")"
ZOYA="$(q "select person_id from avalon_people where display_name = 'Zoya Sheikh'")"
ZOYA_ZONE="$(q "select time_zone from avalon_people where person_id = '$ZOYA'")"
# A check-in keeps the hours of the person who owns the agent, not the company's.
OWNER="$(q "select owner_person_id from avalon_agents where agent_id = '$CHIEF'")"
OWNER_ZONE="$(q "select time_zone from avalon_people where person_id = '$OWNER'")"
[[ -n "$OWNER" && -n "$OWNER_CHAT" ]] || fail "missing the chief of staff's owner or their chat"
TURNS="$ROOT/.t3/avalon-verify/${AVALON_VERIFY_INSTANCE:-default}/verify/turns"
# Start outside the ten-minute pause for a recent conversation with the owner.
move_clock advance 11m
COMPANY="$(q "select time_zone from avalon_trigger_settings limit 1")"
ZONE="$(zone_at 20)"
kv as owner rpc avalon.triggers.setTimeZone "{\"timeZone\":\"$ZONE\"}" >/dev/null
kv as owner rpc avalon.people.updateProfile "{\"personId\":\"$OWNER\",\"timeZone\":\"$ZONE\"}" >/dev/null
# Restore every zone and the quiet hours even when an assertion fails.
restore() {
  kv as owner rpc avalon.people.updateProfile "{\"personId\":\"$OWNER\",\"quietHours\":null}" >/dev/null
  kv as zoya rpc avalon.people.updateProfile "{\"personId\":\"$ZOYA\",\"quietHours\":null}" >/dev/null
  kv as owner rpc avalon.people.updateProfile "{\"personId\":\"$OWNER\",\"timeZone\":\"$OWNER_ZONE\"}" >/dev/null
  kv as owner rpc avalon.people.updateProfile "{\"personId\":\"$ZOYA\",\"timeZone\":\"$ZOYA_ZONE\"}" >/dev/null
  kv as owner rpc avalon.triggers.setTimeZone "{\"timeZone\":\"${COMPANY:-UTC}\"}" >/dev/null
}
trap restore EXIT

# A task of Zoya's that went late yesterday: a fact nobody has told the owner yet.
yesterday="$(node -e 'console.log(new Intl.DateTimeFormat("en-CA",{timeZone:process.argv[2]}).format(+process.argv[1]-86400000))' "$(now_ms)" "$ZONE")"
created="$(kv tool chief record_create "{\"records\":[{\"title\":\"Invented poster $RUN\",\"owner\":\"Zoya Sheikh\",\"due\":\"$yesterday\"}]}" --raw)"
task="$(grep -o 'W-[0-9]*' <<<"$created" | head -1)"
[[ -n "$task" ]] || fail "couldn't make a late task ($created)"

# The first check-in gets the late task and names everything it was given: a fact the agent leaves
# out goes back to the next check-in. Only a check-in started with Run now has scripted words.
first="$(checkin "Told $RUN a" "$ZONE" "03:00")"
[[ -n "$first" ]] || fail "couldn't save the first check-in"
rows "select key from avalon_records" |
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const names=s.trim().split("\n").join(", ");
    require("node:fs").writeFileSync(process.argv[1],JSON.stringify({calls:[
      {name:"avalon_visual",arguments:{title:"Needs a look",html:`<p>${names}</p>`,height:120}},
      {name:"avalon_send",arguments:{text:`Needs a look: ${names}.`,level:"now"}}],reply:""}))})' "$TURNS/$first.json"
kv as owner rpc avalon.checkIns.act "{\"scheduleId\":\"$first\",\"action\":\"run_now\"}" >/dev/null
for _ in $(seq 1 120); do
  first_event="$(event_of "$first")"
  [[ -n "$first_event" && "$(q "select state from avalon_events where event_id = '$first_event'")" == "done" ]] && break
  sleep 1
done
[[ -n "$first_event" ]] || fail "the first check-in queued nothing though $task is late"
[[ "$(q "select state from avalon_events where event_id = '$first_event'")" == "done" ]] || fail "the first check-in's turn never ended"
first_told="$(told_by "$first_event")"
fact="$(grep -m1 "^task_late:$task:" <<<"$first_told" || true)"
[[ -n "$fact" ]] || fail "the first check-in didn't tell $task's late fact (told: $first_told)"
# An unread check-in holds the next one back.
kv as owner rpc avalon.messages.markRead "{\"chatId\":\"$OWNER_CHAT\",\"seq\":$(q "select last_seq from avalon_chats where chat_id = '$OWNER_CHAT'")}" >/dev/null

# With nothing changed, the next check-in runs and queues nothing.
second="$(checkin "Told $RUN b" "$ZONE")"
ran "$second"
[[ -z "$(event_of "$second")" ]] || fail "a check-in with nothing untold queued a turn"

# Moving the due day is a new fact about the same task. Nothing else repeats.
earlier="$(node -e 'console.log(new Date(Date.parse(process.argv[1])-86400000).toISOString().slice(0,10))' "$yesterday")"
kv tool chief record_update "{\"key\":\"$task\",\"due\":\"$earlier\"}" >/dev/null
third="$(checkin "Told $RUN c" "$ZONE")"
ran "$third"
third_event="$(event_of "$third")"
[[ -n "$third_event" ]] || fail "a changed due day started no check-in"
third_told="$(told_by "$third_event")"
changed="$(grep -m1 "^task_late:$task:" <<<"$third_told" || true)"
[[ -n "$changed" && "$changed" != "$fact" ]] || fail "the new due day wasn't told ($third_told)"
while read -r key; do
  expect_not_in "$third_told" "$key" "the changed check-in told $key again"
done <<<"$first_told"

# Nobody has quiet hours until they set their own.
for who in owner:$OWNER zoya:$ZOYA; do
  kv as "${who%%:*}" rpc avalon.people.updateProfile "{\"personId\":\"${who#*:}\",\"quietHours\":{\"from\":\"22:00\",\"to\":\"07:00\"}}" >/dev/null
done

# In hand is quiet. Undo makes the same fact news again, even in quiet hours.
kv as owner rpc avalon.pulse.handle "{\"factKey\":\"$changed\",\"action\":\"got_it\"}" >/dev/null
held="$(checkin "Told $RUN d" "$ZONE")"
ran "$held"
[[ -z "$(event_of "$held")" ]] || fail "a fact in hand queued a turn"
# Changing the company zone moves all-day due timestamps and changes the fact key.
move_clock set "22:05"
kv as owner rpc avalon.pulse.handle "{\"factKey\":\"$changed\",\"action\":\"undo\"}" >/dev/null
# Android exposes the actual notification channel in the fake push capture.
kv as owner rpc avalon.people.updateProfile "{\"personId\":\"$ZOYA\",\"timeZone\":\"$ZONE\"}" >/dev/null
TOKEN="$(node -e 'process.stdout.write(require("node:crypto").createHash("sha256").update(process.argv[1]).digest("hex"))' "$RUN")"
kv as zoya rpc avalon.push.registerDevice "{\"token\":\"$TOKEN\",\"platform\":\"android\",\"apsEnvironment\":\"development\",\"quietChannel\":true}" >/dev/null
RELAY="Proof $RUN: the clinic moved the Thursday review to 10:00."
relayed="$(kv tool chief avalon_relay "{\"to\":\"Zoya Sheikh\",\"text\":\"$RELAY\"}" --as-turn-of owner)"
expect_in "$relayed" "avalon_relay: ok" "the relay in Zoya's quiet hours was refused: $relayed"
[[ "$(q "select count(*) from avalon_messages m join avalon_chats c on c.org_id = m.org_id and c.chat_id = m.chat_id where m.body = '$RELAY' and m.author_kind = 'agent' and c.direct_key = '$ZOYA:$CHIEF'")" == 1 ]] ||
  fail "the relay didn't reach Zoya's chat once in quiet hours"
expect_no_row "select 1 from avalon_held_posts where body = '$RELAY'" "the relay was held"
relay_pushes() { kv push sent | awk -v t="/${TOKEN:0:6}" -v body="$RELAY" 'index($0,t) && index($0,body)'; }
for _ in $(seq 1 30); do
  [[ -n "$(relay_pushes)" ]] && break
  sleep 1
done
expect_in "$(relay_pushes)" "channel avalon.quiet" "the relay didn't push quietly"

night="$(checkin "Told $RUN e" "$ZONE")"
ran "$night"
night_event="$(event_of "$night")"
[[ -n "$night_event" ]] || fail "the reopened fact started no check-in"
expect_in "$(told_by "$night_event")" "$changed" "the night check-in missed the reopened fact"

# Beyond the 25-minute check-in window and the conversation pause, still in quiet hours.
move_clock advance 30m
for _ in $(seq 1 60); do
  [[ "$(q "select state from avalon_events where event_id = '$night_event'")" == done ]] && break
  sleep 1
done
[[ "$(q "select state from avalon_events where event_id = '$night_event'")" == done ]] ||
  fail "the check-in didn't run in quiet hours"
[[ "$(q "select count(*) from avalon_wakeups w join avalon_events e on e.wakeup_id = w.wakeup_id where e.event_id = '$night_event'")" == 1 ]] ||
  fail "the night check-in didn't run exactly once"
[[ "$(relay_pushes | wc -l)" -eq 1 ]] || fail "expected exactly one relay push"
pass "$task told once; unchanged and in hand stayed quiet; changed and reopened were told; night check-in ran once and Zoya got one quiet relay"
