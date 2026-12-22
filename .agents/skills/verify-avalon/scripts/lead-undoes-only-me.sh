#!/usr/bin/env bash
# Dev, P-1's lead, keeps W-4 to "Owners and people on it" and takes it off again from his own sheet; while kept, Zoya doesn't see it and the owner reads who it is kept to.
source "$(dirname "$0")/lib.sh"
TITLE="Set up the appointments API"
# Who sees a task sits under the sheet's More details fold.
open_more() {
  kv as "$1" web open "tasks?task=W-4" >/dev/null
  kv as "$1" web wait "Add a link" >/dev/null
  kv as "$1" web click --name "More" >/dev/null
  kv as "$1" web click --name "More details" --role menuitem >/dev/null
}
# Tasks opens on Mine; the team's tasks she may see are under Team (excluding her own). Arjun's P-1 task shows it loaded.
team_tasks() {
  kv as zoya web open tasks >/dev/null
  kv as zoya web wait "Mine" >/dev/null
  kv as zoya web click --name "Team" --within "Whose list" >/dev/null
  kv as zoya web wait "SMS reminder integration" >/dev/null || fail "Zoya's Team list never loaded"
}
open_more dev
kv as dev web click --name "Who can see this: Owners, whoever has it, gave it or is with it, and the people on Lumen Grove patient booking app. Change" >/dev/null
kv as dev web click --name "Owners and people on it" --role menuitemradio >/dev/null
kv as dev web wait "Only you, the owners and whoever has it" >/dev/null || fail "Dev's sheet never said it is kept to him"
team_tasks
expect_not_in "$(kv as zoya web snapshot --full)" "$TITLE" "Zoya sees W-4 while it is kept to Dev"
open_more owner
kv as owner web wait "Only Dev Malhotra, the owners and whoever has it" >/dev/null || fail "the owner isn't told who W-4 is kept to"
kv as dev web click --name "Who can see this: Only you, the owners and whoever has it or is with it. Change" >/dev/null ||
  fail "Dev has no way to change it back"
kv as dev web click --name "People on it and the project" --role menuitemradio >/dev/null
kv as dev web wait "the people on Lumen Grove patient booking app" >/dev/null || fail "Dev couldn't undo keeping it to himself"
team_tasks
kv as zoya web wait "$TITLE" >/dev/null || fail "W-4 didn't come back to Zoya"
pass "Dev keeps W-4 to the owners and people on it and undoes it himself; Zoya loses it and gets it back; the owner reads it is Dev's"
