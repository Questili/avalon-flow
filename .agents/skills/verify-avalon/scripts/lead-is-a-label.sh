#!/usr/bin/env bash
# A project's lead is a label: Zoya, on P-1 but not its lead, adds a milestone and writes its note
# for every task; Dev, its lead without Money, sees no quote or invoice amount on a screen, in
# search, in his agent's tools or in a group turn; with Money on, he does.
source "$(dirname "$0")/lib.sh"
MONEY='₹|INR|Rs\.? ?[0-9]|\$ ?[0-9]|[0-9]{1,3}(,[0-9]{2,3})+|INV/|INV-[0-9]|QT-[0-9]'
DEV="$(kv people | awk -F '\t' '$1 == "dev" { print $3 }')"
ZOYA="$(kv people | awk -F '\t' '$1 == "zoya" { print $3 }')"
CHIEF="$(kv people | awk -F '\t' '$1 == "chief" { print $3 }')"
MILESTONE="Clinic checkpoint $RUN"
NOTE="Demo every Friday $RUN"
money() { kv as owner rpc avalon.people.setPlaces "{\"personId\":\"$DEV\",\"money\":$1}" >/dev/null; }
trap 'money false' EXIT
money false
project_more() {
  kv as "$1" web open "clients?project=$2" >/dev/null
  kv as "$1" web wait "Tasks · " >/dev/null || fail "$1's $2 page never loaded"
  kv as "$1" web click --name "More Milestones, note for every task, history, details" >/dev/null
  kv as "$1" web wait "Add milestone" >/dev/null
}
no_money() {
  local hits
  # A refusal names back the key asked for ("No entry QT-1"); that tells him nothing.
  hits="$(printf '%s' "$2" | sed -E 's/No entry [A-Z]+-[0-9]+//g' | grep -oE "$MONEY" | sort -u | tr '\n' ' ' || true)"
  [[ -z "$hits" ]] || fail "$1 shows Dev: $hits"
}

# Zoya is on P-1, not its lead: she adds a milestone and writes the note, and Dev reads both.
project_more zoya P-1
kv as zoya web click --name "Add milestone" >/dev/null
kv as zoya web type --name "Name" "$MILESTONE" >/dev/null
kv as zoya web click --name "Add milestone" >/dev/null
kv as zoya web wait "$MILESTONE" >/dev/null || fail "Zoya's milestone isn't on P-1's page"
kv as zoya web click --name "Edit Note for every task" >/dev/null
kv as zoya web type --name "Note for every task" "$NOTE" >/dev/null
kv as zoya web click --name "Save" >/dev/null
kv as zoya web wait "$NOTE" >/dev/null || fail "Zoya's note for every task didn't save"
expect_row "select 1 from avalon_records m join avalon_records p on p.record_id = m.project_id
  where m.register_id = 'milestones' and m.title = '$MILESTONE' and p.key = 'P-1'" \
  "Zoya's milestone isn't filed under P-1"
project_more dev P-1
kv as dev web wait "$MILESTONE" >/dev/null || fail "Dev doesn't see Zoya's milestone"
kv as dev web wait "$NOTE" >/dev/null || fail "Dev doesn't see Zoya's note"

# Dev leads P-1 (QT-1 filed under it) and is on P-2 (INV-1): without Money, no amount anywhere.
for route in tasks "tasks?task=W-1" "clients?project=P-1" "clients?project=P-2" money docs; do
  kv as dev web open "$route" >/dev/null
  no_money "$route" "$(kv as dev web snapshot --full)"
done
project_more dev P-1
no_money "P-1's More fold" "$(kv as dev web snapshot --full)"
for words in "Lumen Grove" "fixed price" "Retainer" "Orbit Dental"; do
  # Built first: macOS bash 3.2 brace-expands a comma'd JSON inside "$(…)" passed as an argument.
  found="$(kv as dev rpc avalon.search "{\"text\":\"$words\",\"everything\":true}" 2>&1 || true)"
  expect_not_in "$found" "avalon-verify:" "Dev's search for \"$words\" failed instead of answering"
  no_money "search \"$words\"" "$found"
done
for call in 'records_query {"list":"quotes"}' 'records_query {"list":"invoices"}' 'record_get {"key":"QT-1"}' 'record_get {"key":"INV-1"}'; do
  tool="${call%% *}"
  said="$(kv tool chief "$tool" "${call#* }" --as-turn-of dev 2>&1 || true)"
  expect_in "$said" "$tool:" "his agent's $call never answered"
  no_money "his agent's $call" "$said"
done
GROUP="$(kv as owner rpc avalon.groups.create "{\"title\":\"Lumen sync $RUN\",\"agentIds\":[\"$CHIEF\"],\"personIds\":[\"$DEV\",\"$ZOYA\"],\"leadAgentId\":\"$CHIEF\"}" | jq -er .chatId)"
group_turn() { kv tool chief record_get '{"key":"QT-1"}' --as-turn-of dev --chat "$GROUP" 2>&1 || true; }
said="$(group_turn)"
expect_in "$said" "record_get:" "the group turn never answered"
no_money "a group turn of his" "$said"

# With Money on, his projects' quote and invoice show their amounts; a turn shared with Zoya still doesn't.
money true
kv as dev web open money >/dev/null
kv as dev web wait "47,200" >/dev/null || fail "Dev with Money doesn't see INV-1's amount"
expect_in "$(kv tool chief record_get '{"key":"QT-1"}' --as-turn-of dev 2>&1)" "10,62,000" \
  "Dev's agent with Money doesn't read QT-1's amount"
expect_in "$(kv as dev rpc avalon.search '{"text":"Retainer","everything":true}' 2>&1)" "INV-1" \
  "Dev's search with Money doesn't find INV-1"
said="$(group_turn)"
expect_in "$said" "record_get:" "the group turn with Money never answered"
no_money "a group turn shared with Zoya" "$said"
money false
kv as dev web open money >/dev/null
kv as dev web wait "47,200" --gone >/dev/null || fail "INV-1's amount stayed after Money went off"
pass "Zoya, on P-1 but not its lead, adds \"$MILESTONE\" and writes its note; Dev, its lead, sees no amount on 7 screens, search, 4 agent calls or a group turn; with Money he sees INV-1 and QT-1, and a turn shared with Zoya still doesn't"
