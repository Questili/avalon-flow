#!/usr/bin/env bash
# The owner gives a new task to Zoya in the web New task form; it shows in her Tasks, her chat says
# who gave it, and she hears it once. Arjun gets neither the task nor the message.
source "$(dirname "$0")/lib.sh"
TITLE="Proof $RUN: check the clinic logo files"
kv as zoya web open engine/tasks >/dev/null
kv as zoya web wait "Design the booking flow screens" >/dev/null || fail "Zoya's Tasks never loaded"
kv as owner web open engine/tasks >/dev/null
kv as owner web click --name "New task" >/dev/null
kv as owner web wait "Assigned to" >/dev/null
kv as owner web type --name "Task" "$TITLE" >/dev/null
kv as owner web click --name "Assigned to" --role combobox >/dev/null
kv as owner web click --name "Zoya Sheikh" --role option >/dev/null
kv as owner web click --name "Add" --role button >/dev/null
# Her page was open all along: the task arrives without a reload.
kv as zoya web wait "$TITLE" >/dev/null || fail "Zoya's open Tasks never showed the task"
task="$(found_by zoya "$RUN" | jq -er '.hits[0].id')" || fail "Zoya's search doesn't find her task"
[[ "$(record zoya tasks "$task" | jq -r '[.blocks[] | select(._tag == "record")][0].row.cells.owner.who[0].name')" == "Zoya Sheikh" ]] ||
  fail "$task isn't Zoya's"
TOLD="Tasks: Rhea Kapoor gave you task “${TITLE}”."
kv as zoya web open chat:chief >/dev/null
kv as zoya web wait "$TOLD" >/dev/null || fail "Zoya's chat doesn't say who gave her the task"
[[ "$(rows "select count(*) from avalon_messages where body like '%$TITLE%'")" == 1 ]] || fail "more than one message names the task"
kv as arjun web open engine/tasks >/dev/null
kv as arjun web click --name "Team, " --role button >/dev/null
kv as arjun web wait "Set up the appointments API" >/dev/null || fail "Arjun's Team list never loaded"
expect_not_in "$(kv as arjun web snapshot --full)" "$TITLE" "Arjun sees Zoya's new task"
cant_open arjun tasks "$task"
pass "$task arrived in Zoya's open Tasks and her chat says Rhea gave it, once; Arjun sees neither"
