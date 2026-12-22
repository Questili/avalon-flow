#!/usr/bin/env bash
# Everyone on P-1 sees its milestones and adds one in the project page's More fold, lead or not: Arjun adds one and Dev and Zoya see it.
source "$(dirname "$0")/lib.sh"
NAME="Pilot clinics live $RUN"
# A project page opens short; its milestones sit under the More fold at its foot.
project_more() {
  kv as "$1" web open "clients?project=P-1" >/dev/null
  kv as "$1" web wait "Tasks · " >/dev/null || fail "$1's project page never loaded"
  kv as "$1" web click --name "More Milestones, note for every task, history, details" >/dev/null
  kv as "$1" web wait "Add milestone" >/dev/null
}
for person in zoya arjun dev; do
  project_more "$person"
  page="$(kv as "$person" web snapshot)"
  expect_in "$page" "Booking flow ready" "$person's project page doesn't show M-1"
  expect_not_in "$page" "No milestones yet" "$person's project page says there are no milestones"
  expect_in "$page" "Add milestone" "$person, on P-1, isn't offered Add milestone"
done
project_more arjun
kv as arjun web click --name "Add milestone" >/dev/null
kv as arjun web type --name "Name" "$NAME" >/dev/null
kv as arjun web click --name "Add milestone" >/dev/null
kv as arjun web wait "$NAME" >/dev/null || fail "Arjun's new milestone isn't on P-1's page"
expect_in "$(kv db "select project_id is not null from avalon_records where register_id = 'milestones' and title = '$NAME'" | tail -1)" "1" "the milestone isn't filed under P-1"
for person in dev zoya; do
  project_more "$person"
  kv as "$person" web wait "$NAME" >/dev/null || fail "$person doesn't see Arjun's milestone"
done
# New task offers the projects each works on (eef1b0595b), under its More fold: Dev both his,
# Zoya P-1 and never P-2, which the host refuses her.
projects() {
  kv as "$1" web open tasks >/dev/null
  kv as "$1" web wait "Mine" >/dev/null
  kv as "$1" web click --name "New task" >/dev/null
  kv as "$1" web click --name "More Repeats, with, client, project and notes" >/dev/null
  kv as "$1" web click --name "Project" --role combobox >/dev/null
  kv as "$1" web snapshot --full
}
options="$(projects dev)"
expect_in "$options" 'option "Lumen Grove patient booking app"' "Dev's New task doesn't offer P-1, which he is on"
expect_in "$options" 'option "Orbit Dental care retainer"' "Dev's New task doesn't offer P-2, which he is on"
options="$(projects zoya)"
expect_in "$options" 'option "Lumen Grove patient booking app"' "Zoya's New task doesn't offer P-1, which she is on"
expect_not_in "$options" 'option "Orbit Dental care retainer"' "Zoya's New task offers P-2, which she isn't on"
refused="$(kv as zoya rpc avalon.work.create "{\"clientRequestId\":\"$SCRIPT-p2-$RUN\",\"title\":\"Not hers $RUN\",\"project\":\"P-2\"}" 2>&1 || true)"
expect_in "$refused" "not_found" "the host filed Zoya's task under P-2, which she isn't on"
pass "Zoya, Arjun and Dev see M-1 and Add milestone; Arjun added \"$NAME\" and Dev and Zoya see it; New task offers Dev P-1 and P-2, Zoya P-1 only, and the host refuses her P-2"
