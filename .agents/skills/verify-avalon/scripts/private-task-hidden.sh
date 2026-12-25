#!/usr/bin/env bash
# The owner marks one of his tasks in the booking project private: Dev (its lead), Zoya and Arjun
# lose it from Tasks, the project's page, search, their agent's answers and the record itself, while
# each still sees the rest. Made not private, it comes back. Zoya, who holds a task, hides her own
# from them the same way, and shows it again herself.
source "$(dirname "$0")/lib.sh"
TITLE="Beta release to two pilot clinics"
ID=tasks:6
# A task each of them always sees, so an empty page can't pass for a hidden one.
sees() {
  case "$1" in
    dev) echo "Design the booking flow screens" ;;
    *) echo "Set up the appointments API" ;;
  esac
}
private() {
  kv as owner web open "engine/tasks?record=$ID" >/dev/null
  eventually on_page owner "What happened" || fail "the owner can't open his task"
  acted owner "[{\"do\":\"edit\",\"id\":\"$ID\",\"with\":{\"private\":\"$1\"}}]" >/dev/null
}
trap 'act owner "[{\"do\":\"edit\",\"id\":\"$ID\",\"with\":{\"private\":\"no\"}}]" >/dev/null' EXIT
team() {
  kv as "$1" web open engine/tasks >/dev/null
  kv as "$1" web click --name "Team, " --role button >/dev/null
  kv as "$1" web wait "$(sees "$1")" >/dev/null || fail "$1's Team list never loaded"
}
project() {
  kv as "$1" web open "engine/projects?record=projects:1" >/dev/null
  kv as "$1" web wait "$(sees "$1")" >/dev/null || fail "$1's project page never listed its tasks"
  # Its tasks start with a few; with five or less there is nothing more to show.
  kv as "$1" web click --name "Show all" >/dev/null 2>&1 || true
}
everywhere() { # <person> <must or mustn't show it>
  local check=expect_in
  [[ "$2" == hidden ]] && check=expect_not_in
  team "$1"
  $check "$(kv as "$1" web snapshot --full)" "$TITLE" "$1's Tasks, while it is $2"
  project "$1"
  $check "$(kv as "$1" web snapshot --full)" "$TITLE" "$1's project page, while it is $2"
  $check "$(kv as "$1" rpc avalon.engine.history '{"record":"projects:1"}')" "$TITLE" "the project's changes as $1 reads them, while it is $2"
  $check "$(found_by "$1" "Beta release")" "$ID" "$1's search, while it is $2"
  local told
  told="$(kv tool chief space_find '{"kind":"tasks"}' --as-turn-of "$1" --raw)"
  expect_in "$told" "$(sees "$1")" "$1's agent read no tasks at all"
  $check "$told" "$TITLE" "$1's agent, while it is $2"
}

# First it shows to all three, so what follows is the switch and nothing else.
private no
for person in dev zoya arjun; do everywhere "$person" shown; done
private yes
for person in dev zoya arjun; do
  everywhere "$person" hidden
  cant_open "$person" tasks "$ID"
  refused "$person" "[{\"do\":\"edit\",\"id\":\"$ID\",\"with\":{\"private\":\"no\"}}]" "Not found." "$person could change the private task"
done
kv as owner web open engine/tasks >/dev/null
kv as owner web wait "$TITLE" >/dev/null || fail "the owner lost his own private task"
private no
for person in dev zoya arjun; do record "$person" tasks "$ID" >/dev/null; done

# Whoever holds a task keeps it private too.
acted zoya '[{"do":"edit","id":"tasks:2","with":{"private":"yes"}}]' >/dev/null
cant_open dev tasks tasks:2
cant_open arjun tasks tasks:2
record zoya tasks tasks:2 >/dev/null
acted zoya '[{"do":"edit","id":"tasks:2","with":{"private":"no"}}]' >/dev/null
record dev tasks tasks:2 >/dev/null
pass "$ID left Dev, Zoya and Arjun's Tasks, project page, search and agents while it was private, and came back; Zoya hid her own from Dev and Arjun and showed it again"
