#!/usr/bin/env bash
# The owner gives a new task to Zoya in the web New task form; it shows in her Tasks, her bell says
# who gave it, once, and no chat does. Arjun gets neither the task nor the message.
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
told() { [[ "$(in_bell zoya "$TITLE" "Rhea Kapoor gave it to you")" == 1 ]]; }
eventually told || fail "Zoya's bell doesn't say once who gave her the task: $(bell zoya)"
in_no_chat "$TITLE"
kv as zoya web click --name "Notifications, " >/dev/null || fail "Zoya's page shows no unread bell"
kv as zoya web click --name "$TITLE Tasks · Rhea Kapoor gave it to you" >/dev/null || fail "her bell doesn't list the task"
opened() { on_page zoya 'complementary "'"$TITLE"'"'; }
eventually opened || fail "a tap on it didn't open the task"
kv as arjun web open engine/tasks >/dev/null
kv as arjun web click --name "Team, " --role button >/dev/null
kv as arjun web wait "Set up the appointments API" >/dev/null || fail "Arjun's Team list never loaded"
expect_not_in "$(kv as arjun web snapshot --full)" "$TITLE" "Arjun sees Zoya's new task"
cant_open arjun tasks "$task"
pass "$task arrived in Zoya's open Tasks and her bell says Rhea gave it, once, and opens it; Arjun sees neither"
