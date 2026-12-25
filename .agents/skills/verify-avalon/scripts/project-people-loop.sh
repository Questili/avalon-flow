#!/usr/bin/env bash
# The owner puts Zoya on the Orbit Dental project from its page: she is told once, opens it, and
# sees its tasks. Taken off, they leave her open Tasks at once. Arjun, not on it, never sees them,
# and Zoya can't put herself on a project.
source "$(dirname "$0")/lib.sh"
TITLE="Visit plan $RUN"
PROJECT="Orbit Dental care retainer"
ZOYA="$(id_of zoya)"
DEV="$(id_of dev)"
on() { acted owner "[{\"do\":\"edit\",\"id\":\"projects:2\",\"with\":{\"people\":[$1]}}]" >/dev/null; }
trap 'on "\"$DEV\""' EXIT
on "\"$DEV\""
team_tasks() {
  kv as "$1" web open engine/tasks >/dev/null
  kv as "$1" web click --name "Team, " --role button >/dev/null
  kv as "$1" web wait "Set up the appointments API" >/dev/null || fail "$1's Team list never loaded"
}
task="$(added owner tasks "{\"what\":\"$TITLE\",\"project\":\"projects:2\"}")"
cant_open zoya projects projects:2
refused zoya "[{\"do\":\"edit\",\"id\":\"projects:2\",\"with\":{\"people\":[\"$ZOYA\"]}}]" "Not found." "Zoya put herself on the project"
team_tasks zoya
expect_not_in "$(kv as zoya web snapshot --full)" "$TITLE" "Zoya sees the project's task before she is on it"

# The owner adds her in the project's own form.
told() { rows "select count(*) from avalon_bell where person_id = '$ZOYA' and about = 'projects:2:given' and line = 'Rhea Kapoor put you on it'"; }
before="$(told)"
kv as owner web open "engine/projects?record=projects:2" >/dev/null
eventually on_page owner "What happened" || fail "the project's page never opened"
kv as owner web click --name "More for Orbit Dental care retainer" >/dev/null || fail "the project has no menu"
kv as owner web click --name "Edit project" --role menuitem >/dev/null
kv as owner web click --name "People" --role combobox >/dev/null || fail "the project's form has no People"
kv as owner web click --name "Zoya Sheikh" --role option >/dev/null
kv as owner web click --name "Save" --role button >/dev/null
# Her Tasks were open all along.
kv as zoya web wait "$TITLE" >/dev/null || fail "Zoya's open Tasks never showed the project's task"
heard() { [[ "$(told)" == $((before + 1)) ]]; }
eventually heard || fail "Zoya was told $(($(told) - before)) times that she was put on the project"
kv as zoya web open "engine/projects?record=projects:2" >/dev/null
kv as zoya web wait "$TITLE" >/dev/null || fail "Zoya can't open the project she is on"
team_tasks arjun
expect_not_in "$(kv as arjun web snapshot --full)" "$TITLE" "Arjun sees the project's task"
cant_open arjun tasks "$task"

team_tasks zoya
kv as zoya web wait "$TITLE" >/dev/null || fail "the task isn't in Zoya's Team list"
on "\"$DEV\""
kv as zoya web wait "$TITLE" --gone >/dev/null || fail "the task stayed in Zoya's open Tasks after she was taken off"
cant_open zoya tasks "$task"
pass "put on the project from its page, Zoya was told once and its task arrived; taken off, it left at once; Arjun never saw it"
