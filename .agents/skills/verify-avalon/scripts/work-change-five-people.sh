#!/usr/bin/env bash
# Meera adds a task, the owner gives it to Zoya, then takes it back, while five people have Tasks
# open. Each page gets the task itself or nothing and shows it come and go. Tasks groups rows by
# whose move it is, so a page the change reaches reads Work once to place it; no other page reads.
source "$(dirname "$0")/lib.sh"
PEOPLE=(owner meera dev zoya arjun)
TITLE="Proof $RUN: send the venue the floor plan"
id_of() { kv people | awk -F'\t' -v who="$1" '$1 == who { print $3 }'; }
for one in "${PEOPLE[@]}"; do kv as "$one" web open tasks >/dev/null; done
# Tasks opens on Mine; the owner reads the team's, where Meera's new task shows.
kv as owner web click --name "Team" --within "Whose list" >/dev/null || fail "the owner's Tasks has no Team list"
# Let each page finish its own first reads before anything is counted.
sleep 4
watch() { kv as "$1" wire "$2" "$3" --watch "$(IFS=,; echo "${PEOPLE[*]}")" --settle 5 --find "$RUN"; }
row() { jq -c --arg who "$2" 'select(.person == $who)' <<<"$1"; }
# Reads one page made because of the change: Work's list and counts are the ones this change moves.
work_reads() { row "$1" "$2" | jq '(.methods["avalon.work.list"] // 0) + (.methods["avalon.work.summary"] // 0)'; }
# A page the change reaches reads each once at most; a page it doesn't reach reads nothing.
reads_ok() {
  local reached="$2" one
  for one in "${PEOPLE[@]}"; do
    if [[ " $reached " == *" $one "* ]]; then
      [[ $(row "$1" "$one" | jq '[(.methods["avalon.work.list"] // 0), (.methods["avalon.work.summary"] // 0)] | max') -le 1 ]] ||
        fail "$one's page read Work more than once after $3"
    else
      [[ $(work_reads "$1" "$one") -eq 0 ]] || fail "$one's page read Work after $3, which it can't see"
    fi
  done
}
total() { jq -s "[.[] | select(.person) | .$2] | add" <<<"$1"; }
# The task's own row in their list; a chat notice also names the task, so the row is what counts.
row_shown() { contains "$(kv as "$1" web snapshot)" "button \"$TITLE"; }
# Everything open they may see, as they ask the host: their pages sit on Mine, where another's task never shows.
open_work() { kv as "$1" rpc avalon.work.list '{"open":true}'; }
report() { echo "     $1: $(total "$2" bytesIn) B in, $(total "$2" deflatedIn) B deflated, $(total "$2" requests) requests; $(jq -sc '[.[] | select(.person) | "\(.person) \(.bytesIn)/\(.requests)"] | join(", ")' <<<"$2")" >&2; }

made=$(watch meera avalon.work.create "{\"clientRequestId\":\"proof-$RUN\",\"title\":\"$TITLE\"}")
KEY=$(head -1 <<<"$made" | jq -r '.result.key')
[[ "$KEY" == W-* ]] || fail "the task wasn't made: $(head -1 <<<"$made")"
report "Meera adds $KEY" "$made"
reads_ok "$made" "owner meera" "the new task"
for one in owner meera; do
  [[ $(row "$made" "$one" | jq .found) -ge 1 ]] || fail "$one's page never got the new task"
  row_shown "$one" || fail "$one's Tasks doesn't show $KEY"
done
for one in dev zoya arjun; do
  [[ $(row "$made" "$one" | jq .found) -eq 0 ]] || fail "$one's page was sent a task they can't see"
  expect_not_in "$(open_work "$one")" "$TITLE" "$one sees Meera's unshared task"
done

gave=$(watch owner avalon.work.assign "{\"key\":\"$KEY\",\"to\":{\"_tag\":\"person\",\"personId\":\"$(id_of zoya)\"}}")
report "owner gives it to Zoya" "$gave"
reads_ok "$gave" "owner meera zoya" "the assignment"
[[ $(row "$gave" zoya | jq .found) -ge 1 ]] || fail "Zoya's page never got her new task"
row_shown zoya || fail "Zoya's Tasks doesn't show $KEY"
for one in dev arjun; do
  [[ $(row "$gave" "$one" | jq .found) -eq 0 ]] || fail "$one's page was sent Zoya's task"
  expect_not_in "$(open_work "$one")" "$TITLE" "$one sees Zoya's task"
done

back=$(watch owner avalon.work.assign "{\"key\":\"$KEY\",\"to\":{\"_tag\":\"person\",\"personId\":\"$(id_of owner)\"}}")
report "owner takes it back" "$back"
reads_ok "$back" "owner meera zoya" "taking the task back"
row_shown zoya && fail "$KEY stayed in Zoya's Tasks after it left her"
for one in dev arjun; do
  [[ $(row "$back" "$one" | jq .found) -eq 0 ]] || fail "$one's page was told of a task they never saw"
done
row_shown owner && fail "$KEY stayed in the owner's Team list after he took it back"
kv as owner web click --name "Mine" --within "Whose list" >/dev/null || fail "the owner's Tasks has no Mine list"
row_shown owner || fail "the owner lost the task he took back"
pass "five pages got $KEY itself or nothing, only the pages it reached read Work, once at most, and showed it come and go"
