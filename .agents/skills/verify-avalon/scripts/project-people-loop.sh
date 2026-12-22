#!/usr/bin/env bash
# The owner puts Zoya on P-2 from its page: she is told once, with a way to it, and sees its tasks; taken off, they leave her open Tasks at once. Arjun, not on it, never sees them; Zoya can't put herself on a project.
source "$(dirname "$0")/lib.sh"
TITLE="Visit plan $RUN"
# Project work held by someone else belongs to Team, not Mine. A list that never loaded hides
# everything, so each waits for a P-1 task the person holds.
team_tasks() {
  local own
  case "$1" in
    zoya) own="Design the booking flow screens" ;;
    arjun) own="SMS reminder integration" ;;
  esac
  kv as "$1" web open tasks >/dev/null
  kv as "$1" web click --name Team --role button >/dev/null
  expect_in "$(kv as "$1" web snapshot)" 'Team,' "no Team list"
  kv as "$1" web wait "$own" >/dev/null || fail "$1's Team list never loaded"
}
ZOYA="$(kv people | awk -F'\t' '$1=="zoya"{print $3}')"
# Noon on Zoya's clock, so her notice isn't held for quiet hours whenever the run starts.
NOON="$(zone_at 12)"
ZOYA_ZONE="$(kv db "select time_zone from avalon_people where person_id = '$ZOYA'" | tail -1)"
kv as owner rpc avalon.people.updateProfile "{\"personId\":\"$ZOYA\",\"timeZone\":\"$NOON\"}" >/dev/null
trap 'kv as owner rpc avalon.people.updateProfile "{\"personId\":\"$ZOYA\",\"timeZone\":\"$ZOYA_ZONE\"}" >/dev/null' EXIT
kv as owner rpc avalon.work.create "{\"clientRequestId\":\"$SCRIPT-$RUN\",\"title\":\"$TITLE\",\"project\":\"P-2\"}" >/dev/null
# She is refused putting herself on it, and doesn't see it before.
refused="$(kv as zoya rpc avalon.work.projectPeople "{\"key\":\"P-2\",\"add\":[{\"_tag\":\"person\",\"personId\":\"$ZOYA\"}]}" 2>&1 || true)"
expect_in "$refused" "AvalonChatError" "Zoya put herself on P-2"
team_tasks zoya
expect_not_in "$(kv as zoya web snapshot --full)" "$TITLE" "Zoya sees P-2's task before she is on it"
# The owner adds her from the project's People section.
kv as owner web open "tasks?project=P-2" >/dev/null
# It opens in Spaces' Projects, whose panel loads after the page.
kv as owner web wait "Add people" >/dev/null || fail "P-2's page never showed its people"
kv as owner web click --name "Add people" >/dev/null
kv as owner web click --name "Zoya Sheikh" --role checkbox >/dev/null
kv as owner web click --name "Add" >/dev/null
kv as owner web wait "Who's on this project" --gone >/dev/null || fail "the Add people sheet never closed"
expect_in "$(kv as owner web snapshot)" "Take Zoya Sheikh off" "P-2's People never listed Zoya"
team_tasks zoya
kv as zoya web wait "$TITLE" >/dev/null || fail "Zoya's Tasks never showed P-2's task"
kv as zoya web open chat:chief >/dev/null
NOTICE="Rhea Kapoor added you to P-2 Orbit Dental care retainer"
kv as zoya web wait "$NOTICE" >/dev/null || fail "Zoya wasn't told she was added"
kv as zoya web click --role link --name "$NOTICE" --nth 1 >/dev/null || fail "the notice has no way to the project"
# Its list row has the same name: the project's own panel heading is what shows it opened.
page=""
for _ in $(seq 1 20); do
  page="$(kv as zoya web snapshot)"
  contains "$page" 'heading "Orbit Dental care retainer"' && break
  sleep 1
done
expect_in "$page" 'heading "Orbit Dental care retainer"' "the notice didn't reach P-2's page"
team_tasks arjun
expect_not_in "$(kv as arjun web snapshot --full)" "$TITLE" "Arjun sees P-2's task"
# Taken off, it leaves her open Tasks without a reload.
team_tasks zoya
kv as zoya web wait "$TITLE" >/dev/null
kv as owner web open "tasks?project=P-2" >/dev/null
# It opens in Spaces' Projects, whose panel loads after the page.
kv as owner web wait "Add people" >/dev/null || fail "P-2's page never showed its people"
kv as owner web click --name "Take Zoya Sheikh off" >/dev/null
kv as owner web wait "Take Zoya Sheikh off this project?" >/dev/null
kv as owner web click --role button --name "Take Zoya Sheikh off" >/dev/null
kv as zoya web wait "$TITLE" --gone >/dev/null || fail "P-2's task stayed in Zoya's Tasks after she was taken off"
pass "Zoya added to P-2 from its page is told and sees its tasks; taken off, they leave at once; Arjun never sees them"
