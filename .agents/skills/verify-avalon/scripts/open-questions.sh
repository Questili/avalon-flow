#!/usr/bin/env bash
# Finance asks the owner about tasks:4 on a card; an ask with a default is refused, and asking about
# tasks:4 again replaces the first, so one stays open. The owner sees it in Waiting on you; Zoya, a
# member, doesn't. Its day passes: Finance is woken once and told it is unanswered, and the card
# stays open until it expires a week on. A second ask is withdrawn once; a second close is refused.
source "$(dirname "$0")/lib.sh"
q() { kv db "$1" | tail -1; }
ask() { q "select $2 from avalon_asks where question like '%$1%' order by serial desc limit 1"; }
# Hours from the instance's now until a stored time, plus one: how far the clock moves to pass it.
hours_to() {
  local moved
  moved="$(clock_moved_minutes)" || exit 1
  q "select cast((($1) - unixepoch('subsec') * 1000 - $moved * 60000) / 3600000 as int) + 1"
}
until_db() {
  for _ in $(seq 1 60); do
    [[ "$(q "$1")" == "$2" ]] && return 0
    sleep 3
  done
  fail "$3 (\"$1\" never gave \"$2\")"
}
# Waiting on you in the chat list, opened when it is folded; a person with nothing waiting has none.
waiting() {
  kv as "$1" web open home >/dev/null
  local page
  page="$(kv as "$1" web snapshot --full)"
  if contains "$page" 'button "Waiting on you' && ! contains "$page" '[expanded]'; then
    kv as "$1" web click --name "Waiting on you" >/dev/null
    page="$(kv as "$1" web snapshot --full)"
  fi
  echo "$page"
}
ANSWERS='[{"label":"Drop it"},{"label":"Keep it"}]'

# Finance asks about tasks:4 with no day named: Avalon Flow sets the day and an end a week after it.
FIRST="tasks:4 has had no update in two weeks. Shall I drop it? ($RUN)"
out="$(kv tool finance avalon_ask "{\"question\":\"$FIRST\",\"answers\":$ANSWERS,\"about\":[\"tasks:4\"]}" \
  --say "anything stale on the board?" --reply "One question for you.")"
expect_in "$out" "avalon_ask: ok" "Finance's ask was refused: $out"
FIRST_ID="$(ask "$FIRST" ask_id)"
[[ -n "$FIRST_ID" ]] || fail "the ask stored nothing"
[[ "$(ask "$FIRST" "coalesce(ending, 'open') || ':' || person_name")" == "open:Rhea Kapoor" ]] ||
  fail "the ask isn't open and waiting on the owner"

# A default is refused: the ask waits for an answer, and nothing is stored.
DEFAULT="Drop tasks:4 unless you say otherwise? ($RUN)"
out="$(kv tool finance avalon_ask "{\"question\":\"$DEFAULT\",\"answers\":$ANSWERS,\"default\":\"Drop it\",\"about\":[\"tasks:4\"]}" \
  --say "just drop it if I don't answer" --reply "I'll wait for you.")"
expect_not_in "$out" "avalon_ask: ok" "an ask with a default was taken"
expect_in "$out" "There's no default" "the refusal doesn't say there is no default"
[[ "$(q "select count(*) from avalon_asks where question like '%$DEFAULT%'")" == 0 ]] || fail "the refused ask was stored"

# Asked again about tasks:4 in other words: the new card replaces the first, so one stays open.
ASK="tasks:4 has gone quiet for two weeks. Drop it or keep it? ($RUN)"
out="$(kv tool finance avalon_ask "{\"question\":\"$ASK\",\"answers\":$ANSWERS,\"about\":[\"tasks:4\"]}" \
  --say "and tasks:4?" --reply "Asked about tasks:4.")"
expect_in "$out" "avalon_ask: ok" "Finance's second ask was refused: $out"
QID="$(ask "$ASK" ask_id)"
[[ "$(q "select ending from avalon_asks where ask_id = '$FIRST_ID'")" == replaced ]] || fail "the first ask about tasks:4 wasn't replaced"
[[ "$(q "select count(*) from avalon_asks a where ending is null and exists (select 1 from json_each(a.about_json) where value = 'tasks:4') and question like '%($RUN)%'")" == 1 ]] ||
  fail "more or less than one ask about tasks:4 is open"

# The owner sees it in Waiting on you; Zoya, a member, doesn't.
expect_in "$(waiting owner)" "Drop it or keep it? ($RUN)" "Waiting on you doesn't show Finance's ask"
expect_not_in "$(waiting zoya)" "$RUN" "Zoya's Waiting on you shows the owner's question"

# Its day passes: Finance is woken once, told the owner hasn't answered, and the card stays open.
kv clock advance "$(hours_to "$(ask "$ASK" due_at)")h" >/dev/null
until_db "select due_woken_at is not null from avalon_asks where ask_id = '$QID'" 1 "the day passed and Finance wasn't woken"
# The turn's event quotes the ask as data, so its quotes are escaped: match its words and this run.
told=""
for _ in $(seq 1 30); do
  told="$(kv prompt wait "Rhea Kapoor hasn't answered" --timeout 10 2>/dev/null || true)"
  contains "$told" "Drop it or keep it? ($RUN)" && break
  sleep 3
done
expect_in "$told" "Drop it or keep it? ($RUN)" "Finance's turn wasn't told the ask is unanswered"
[[ "$(ask "$ASK" "coalesce(ending, 'open')")" == open ]] || fail "the ask didn't stay open at its day"
kv clock advance 1d >/dev/null
sleep 10 # a second sweep after the move; nothing more must be queued
[[ "$(q "select count(*) from avalon_events where dedupe_key = 'ask:$QID:due'")" == 1 ]] || fail "the day's wake was queued more or less than once"
expect_in "$(waiting owner)" "Drop it or keep it? ($RUN)" "Waiting on you dropped the ask after its day"

# A week after its day it expires: the card says so and leaves Waiting on you.
kv clock advance "$(hours_to "$(ask "$ASK" expires_at)")h" >/dev/null
until_db "select ending from avalon_asks where ask_id = '$QID'" expired "the ask never expired"
expect_in "$(q "select state_json from avalon_widgets where widget_id = (select widget_id from avalon_asks where ask_id = '$QID')")" \
  "No answer by" "the expired card doesn't say it went unanswered"
expect_not_in "$(waiting owner)" "Drop it or keep it? ($RUN)" "Waiting on you still shows the expired ask"

# Finance withdraws another ask; its card takes no more answers, and a second close is refused.
SEND="Shall I send Orbit Dental the overdue reminder for invoices:1? ($RUN)"
out="$(kv tool finance avalon_ask "{\"question\":\"$SEND\",\"answers\":[{\"label\":\"Send it\"},{\"label\":\"Not yet\"}],\"about\":[\"invoices:1\"]}" \
  --say "what about invoices:1?" --reply "That one needs you.")"
expect_in "$out" "avalon_ask: ok" "the invoices:1 ask was refused: $out"
SID="$(ask "$SEND" ask_id)"
out="$(kv tool finance avalon_ask "{\"close\":\"$SID\"}" --say "drop the invoices:1 question" --reply "Withdrawn.")"
expect_in "$out" "avalon_ask: ok" "Finance couldn't withdraw its own ask: $out"
[[ "$(ask "$SEND" ending)" == withdrawn ]] || fail "the invoices:1 ask wasn't withdrawn"
out="$(kv tool finance avalon_ask "{\"close\":\"$SID\"}" --say "withdraw it again" --reply "Already withdrawn.")"
expect_not_in "$out" "avalon_ask: ok" "the same ask was withdrawn twice"
# Leave the clock a whole number of days ahead, so later scripts' hours of the day still hold.
moved="$(clock_moved_minutes)"
(((1440 - moved % 1440) % 1440 == 0)) || kv clock advance "$(((1440 - moved % 1440) % 1440))m" >/dev/null
pass "Finance asked about tasks:4 ($QID), a default was refused and a second ask replaced the first; the owner saw it waiting and Zoya didn't; its day woke Finance once and it expired a week on; the invoices:1 ask ($SID) was withdrawn once"
