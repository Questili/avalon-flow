#!/usr/bin/env bash
# The owner keeps W-6 to "Owners and people on it"; the project's lead and members find it nowhere: Tasks, the project page (which loads for each) and its count, search, pulse.
source "$(dirname "$0")/lib.sh"
TITLE="Beta release to two pilot clinics"
# A task each of them holds in P-1, by title: rows show who has it, not the key.
holds() {
  case "$1" in
    dev) echo "Set up the appointments API" ;;
    zoya) echo "Design the booking flow screens" ;;
    arjun) echo "SMS reminder integration" ;;
  esac
}
# Team excludes the reader's own tasks, so each waits for another teammate's seeded P-1 task.
teammate_holds() {
  case "$1" in
    dev) echo "Design the booking flow screens" ;;
    zoya | arjun) echo "Set up the appointments API" ;;
  esac
}
kv as owner web open "tasks?task=W-6" >/dev/null
kv as owner web wait "Add a link" >/dev/null
# Who sees a task sits under the sheet's More details fold.
kv as owner web click --name "More" >/dev/null
kv as owner web click --name "More details" --role menuitem >/dev/null
kv as owner web click --name "Who can see this" >/dev/null
kv as owner web click --name "Owners and people on it" --role menuitemradio >/dev/null
kv as owner web wait "Only you, the owners and whoever has it" >/dev/null || fail "the owner's sheet never said who sees it now"
kv as owner web open tasks >/dev/null
expect_in "$(kv as owner web snapshot)" "$TITLE" "the owner lost his own private task"
for person in dev zoya arjun; do
  # Tasks opens on Mine; other people's visible tasks are under Team.
  kv as "$person" web open tasks >/dev/null
  kv as "$person" web wait "Mine" >/dev/null
  kv as "$person" web click --name "Team" --within "Whose list" >/dev/null
  kv as "$person" web wait "$(teammate_holds "$person")" >/dev/null || fail "$person's Team list never loaded"
  expect_not_in "$(kv as "$person" web snapshot --full)" "$TITLE" "$person's Tasks shows it"
  kv as "$person" web open "clients?project=P-1" >/dev/null
  kv as "$person" web wait "Tasks · " >/dev/null || fail "$person's project page never listed its tasks"
  page="$(kv as "$person" web snapshot --full)"
  expect_not_in "$page" "$TITLE" "$person's project page shows it"
  expect_not_in "$page" "W-6" "$person's project page shows its key"
  # A page that failed to load hides everything: each must list a task this person holds.
  expect_not_in "$page" "Couldn't load Work" "$person's project page can't load its tasks"
  expect_in "$page" "$(holds "$person")" "$person's project page doesn't list their own task"
  expect_not_in "$(kv as "$person" rpc avalon.search "{\"text\":\"Beta release\"}")" "W-6" "$person's search finds it"
  expect_not_in "$(kv as "$person" rpc avalon.pulse.read)" "W-6" "$person's pulse names it"
done
# The project's lead sees a count; it must be the count of the tasks he is shown, the first few
# on the page and the rest behind "All N open tasks".
kv as dev web open "clients?project=P-1" >/dev/null
kv as dev web wait "Tasks · " >/dev/null
page="$(kv as dev web snapshot --full)"
count="$(grep -oE 'heading "Tasks · [0-9]+ open"' <<<"$page" | grep -oE '[0-9]+' | head -1)"
rows="$(sed -n '/heading "Tasks · /,/heading "People/p' <<<"$page" | grep 'button "' |
  grep -c -v -e ' Milestone · ' -e 'button "Add a task"' -e 'button "All [0-9]* open task' || true)"
[[ -n "$count" ]] || fail "Dev's project page gives no open count"
if ((count > rows)) || contains "$page" "All $count open tasks"; then
  expect_in "$page" "All $count open task" "Dev's project page says $count open, lists $rows and no way to the rest"
  listed="$(kv as dev rpc avalon.work.list '{"project":"P-1","open":true,"limit":100}')"
  shown="$(jq -er 'select(.nextCursor == null) | .records | length' <<<"$listed")" || fail "Dev's seeded task list was incomplete"
  [[ "$count" == "$shown" ]] || fail "Dev's project page says $count open but Dev can read $shown tasks"
  kv as dev web click --name "All $count open tasks" >/dev/null
  kv as dev web wait "All $count open tasks" --gone >/dev/null
  kv as dev web wait "$(holds dev)" >/dev/null || fail "Dev's full project task list never loaded"
  tasks="$(kv as dev web snapshot)"
  expect_not_in "$tasks" "$TITLE" "Dev's full project task list shows W-6"
  while IFS= read -r title; do
    expect_in "$tasks" "button \"$title" "Dev's full project task list omits $title"
  done <<<"$(jq -r '.records[].title' <<<"$listed")"
else
  [[ "$count" == "$rows" ]] || fail "Dev's project page says $count open but lists $rows tasks"
fi
pass "W-6 is hidden from Dev, Zoya and Arjun everywhere; Dev's count ($count) matches his list"
