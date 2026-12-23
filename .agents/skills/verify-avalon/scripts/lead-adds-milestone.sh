#!/usr/bin/env bash
# Everyone on a project sees its milestones and adds one from its page, lead or not: Arjun adds one
# and Dev and Zoya see it. New task offers each the projects they are on, and the host refuses Zoya
# a task under the one she isn't on.
source "$(dirname "$0")/lib.sh"
NAME="Pilot clinics live $RUN"
P1="Lumen Grove patient booking app"
P2="Orbit Dental care retainer"
project() {
  kv as "$1" web open "engine/projects?record=projects:1" >/dev/null
  kv as "$1" web wait "$2" >/dev/null || fail "$1's project page doesn't show $2"
}
for person in zoya arjun dev; do
  project "$person" "Booking flow ready"
  expect_in "$(kv as "$person" web snapshot)" 'button "Add milestone"' "$person, on the project, isn't offered Add milestone"
done
project arjun "Booking flow ready"
kv as arjun web click --name "Add milestone" --within "$P1" --nth 1 >/dev/null
kv as arjun web wait "Name" >/dev/null
kv as arjun web type --name "Name" "$NAME" >/dev/null
kv as arjun web click --name "Add" --role button >/dev/null
kv as arjun web wait "$NAME" >/dev/null || fail "Arjun's new milestone isn't on the project's page"
for person in dev zoya; do project "$person" "$NAME"; done
[[ "$(kv as dev rpc avalon.engine.page '{"space":"projects","record":"projects:1"}' | grep -o "$NAME" | wc -l | tr -d ' ')" -ge 1 ]] ||
  fail "the milestone isn't filed under the project"

projects() {
  kv as "$1" web open engine/tasks >/dev/null
  kv as "$1" web click --name "New task" >/dev/null
  kv as "$1" web click --name "More details" --role button >/dev/null
  kv as "$1" web click --name "Project" --role combobox >/dev/null
  kv as "$1" web wait "$P1" >/dev/null || fail "$1's New task doesn't offer $P1"
  kv as "$1" web snapshot --full
}
expect_in "$(projects dev)" "$P2" "Dev's New task doesn't offer $P2, which he is on"
expect_not_in "$(projects zoya)" "$P2" "Zoya's New task offers $P2, which she isn't on"
refused zoya "[{\"do\":\"add\",\"kind\":\"tasks\",\"with\":{\"what\":\"Not hers $RUN\",\"project\":\"projects:2\"}}]" "Not found." "the host filed Zoya's task under a project she isn't on"
pass "Arjun added \"$NAME\" and Dev and Zoya see it; New task offers Dev both projects, Zoya only hers, and the host refuses her the other"
