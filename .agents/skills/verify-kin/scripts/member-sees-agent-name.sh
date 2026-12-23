#!/usr/bin/env bash
# A task Finance holds in Zoya's project reads "Finance" to her, who can't message Finance: in her
# Tasks, the task's page and its Assigned to filter, never "An agent" or a blank.
source "$(dirname "$0")/lib.sh"
TITLE="Reconcile clinics $RUN"
task="$(added owner tasks "{\"what\":\"$TITLE\",\"project\":\"projects:1\",\"owner\":\"$(id_of finance)\"}")"
kv as zoya web open engine/tasks >/dev/null
kv as zoya web click --name "Team, " --role button >/dev/null
kv as zoya web wait "$TITLE" >/dev/null || fail "Zoya never saw Finance's task"
row="$(kv as zoya web snapshot --full | grep "$TITLE" | grep -v "Mark done\|More for" | head -1)"
expect_in "$row" "Finance" "Zoya's row doesn't name Finance"
kv as zoya web open "engine/tasks?record=$task" >/dev/null
kv as zoya web wait "What happened" >/dev/null || fail "Zoya can't open $task"
page="$(kv as zoya web snapshot --full)"
expect_in "$page" "Finance" "the task's page doesn't name who has it"
expect_not_in "$page" "An agent" "the task's page"
expect_not_in "$page" "Someone else" "the task's page"
told="$(kv tool chief space_find "{\"id\":\"$task\"}" --as-turn-of zoya --raw)"
expect_in "$told" "Finance" "Zoya's own agent doesn't say Finance has it"
# Messaging stays as the owner set it: Finance isn't among her chats.
kv as zoya web open home >/dev/null
home="$(kv as zoya web snapshot --full)"
expect_in "$home" 'link "Chief of staff' "Zoya's chats never loaded"
expect_not_in "$home" 'link "Finance' "Zoya can message Finance"
pass "Zoya reads Finance as the holder in her list, on the page and from her agent, and still can't message it"
