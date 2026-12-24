#!/usr/bin/env bash
# Meera adds a task, the owner gives it to Zoya, then takes it back, while five people have Tasks
# open. Each page that may show it gets it and shows it come and go; the others are sent nothing
# about it. A page the change reaches reads again at most once; a page it doesn't reach never does.
source "$(dirname "$0")/lib.sh"
PEOPLE=(owner meera dev zoya arjun)
TITLE="Proof $RUN: send the venue the floor plan"
for one in "${PEOPLE[@]}"; do
  kv as "$one" web open engine/tasks >/dev/null
  kv as "$one" web wait "Mine" >/dev/null || fail "$one's Tasks never loaded"
done
# Each page finishes its own first reads before anything is counted.
sleep 4
watch() { kv as "$1" wire avalon.engine.act "$(jq -nc --arg id "five-$RUN-$RANDOM" --argjson commands "$2" '{requestId:$id,commands:$commands}')" --watch "$(IFS=,; echo "${PEOPLE[*]}")" --settle 5 --find "$RUN"; }
row() { jq -c --arg who "$2" 'select(.person == $who)' <<<"$1"; }
reads() { row "$1" "$2" | jq '[.methods | to_entries[] | select(.key | test("^avalon\\.engine\\.(page|list|search)")) | .value] | max // 0'; }
reads_ok() {
  # $4 may read again for a count, and is sent nothing about the task itself.
  local reached="$2" one
  for one in "${PEOPLE[@]}"; do
    [[ -n "$(row "$1" "$one")" ]] || fail "nothing was measured for $one after $3"
    if [[ " $reached " == *" $one "* ]]; then
      (($(reads "$1" "$one") <= 1)) || fail "$one's page read again $(reads "$1" "$one") times after $3: $(row "$1" "$one")"
      (($(row "$1" "$one" | jq .found) >= 1)) || fail "$one's page was never sent $3"
    else
      [[ "${4:-}" == "$one" ]] && (($(reads "$1" "$one") <= 1)) ||
        (($(reads "$1" "$one") == 0)) || fail "$one's page read again after $3, which it can't see: $(row "$1" "$one")"
      (($(row "$1" "$one" | jq .found) == 0)) || fail "$one's page was sent $3, which it can't see"
    fi
  done
}
total() { jq -s "[.[] | select(.person) | .$2] | add" <<<"$1"; }
report() { echo "     $1: $(total "$2" bytesIn) B in, $(total "$2" deflatedIn) B deflated, $(total "$2" requests) requests; $(jq -sc '[.[] | select(.person) | "\(.person) \(.bytesIn)/\(.requests)"] | join(", ")' <<<"$2")" >&2; }
# Every open task they may see, whichever list it stands in.
finds() { contains "$(found_by "$1" "$RUN")" "$RUN"; }
done_ok() { jq -e 'select(.result) | .result._tag == "done"' >/dev/null <<<"$1" || fail "$2 wasn't saved: $(head -1 <<<"$1")"; }

# The owner stands on Mine, so what is Meera's only moves his Team count; Team shows him the task.
team() { kv as owner web snapshot --full | grep -o 'button "Team, [0-9]*' | grep -o '[0-9]*$'; }
before="$(team)"
made=$(watch meera "[{\"do\":\"add\",\"kind\":\"tasks\",\"with\":{\"what\":\"$TITLE\"}}]")
done_ok "$made" "Meera's task"
ID="$(jq -r 'select(.result) | .result.wrote[0].id' <<<"$made")"
report "Meera adds $ID" "$made"
reads_ok "$made" "meera" "Meera's new task" owner
counted() { [[ "$(team)" == "$((before + 1))" ]]; }
eventually counted || fail "the owner's Team count stayed $(team) after Meera's task (was $before)"
kv as owner web click --name "Team, $(team)" >/dev/null
eventually on_page owner "$TITLE" || fail "the owner's Team doesn't show Meera's $ID"
eventually on_page meera "Mark done: $TITLE" || fail "Meera's Tasks doesn't show her own $ID"
for one in dev zoya arjun; do ! finds "$one" || fail "$one finds Meera's unshared task"; done

gave=$(watch owner "[{\"do\":\"edit\",\"id\":\"$ID\",\"with\":{\"owner\":\"$(id_of zoya)\"}}]")
done_ok "$gave" "giving it to Zoya"
report "the owner gives it to Zoya" "$gave"
reads_ok "$gave" "owner meera zoya" "Zoya's new task"
eventually on_page zoya "Mark done: $TITLE" || fail "Zoya's Tasks doesn't show $ID"
# Her own list is empty again, so her page turns to the team's, where it stands as Zoya's.
eventually on_page meera "$TITLE Zoya Sheikh" || fail "Meera's Tasks doesn't show $ID as Zoya's"
for one in dev arjun; do ! finds "$one" || fail "$one finds Zoya's task"; done

back=$(watch owner "[{\"do\":\"edit\",\"id\":\"$ID\",\"with\":{\"owner\":\"$(id_of owner)\"}}]")
done_ok "$back" "taking it back"
report "the owner takes it back" "$back"
for one in dev arjun; do
  (($(row "$back" "$one" | jq .found) == 0)) || fail "$one's page was told of a task they never saw"
  (($(reads "$back" "$one") == 0)) || fail "$one's page read again for a task they never saw"
done
eventually off_page zoya "Mark done: $TITLE" || fail "$ID stayed in Zoya's Tasks after it left her"
! finds zoya || fail "Zoya still finds the task that left her"
eventually on_page owner "Mark done: $TITLE" || fail "the owner's Tasks doesn't show the task he took back"
pass "five pages got $ID or nothing, each read again at most once, and showed it come and go"
