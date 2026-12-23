#!/usr/bin/env bash
# Members see no amount and no quote or invoice anywhere: Dev, who leads a project that has a quote,
# Zoya, who looks after clients, and Arjun. Every Space's page, the projects' and clients' own pages,
# the playbook on money, search, and what their agent reads, alone and in a group. The owner's reads
# of the same places prove there was something to hide.
source "$(dirname "$0")/lib.sh"
MONEY='₹|INR|Rs\.? ?[0-9]|\$ ?[0-9]|[0-9]{1,3}(,[0-9]{2,3})+|INV/|QT/'
SPACES=(clients deals overview invoices spending bank plans projects tasks)
RECORDS=(projects:1 projects:2 clients:1 clients:2 invoices:1 quotes:1)
WORDS=("Lumen Grove" "Retainer" "Orbit Dental" "fixed price")
amounts() { grep -oE "$MONEY" <<<"$1" | sort -u | tr '\n' ' ' || true; }
no_money() { [[ -z "$(amounts "$2")" ]] || fail "$1 shows: $(amounts "$2")"; }
of_kind() { case "$1" in quotes:*) echo invoices ;; *) echo "${1%%:*}" ;; esac; }
titled() { record owner "$(of_kind "$1")" "$1" | jq -er '.about.row.title'; }
declare -a TITLES
for at in "${!RECORDS[@]}"; do TITLES[at]="$(titled "${RECORDS[at]}")" || fail "the owner can't open ${RECORDS[at]}"; done

# The owner's own reads hold money, so the pattern and the places are the right ones.
for id in projects:1 invoices:1 quotes:1; do
  [[ -n "$(record owner "$(of_kind "$id")" "$id" | grep -o '"minor":[1-9][0-9]*' | head -1)" ]] || fail "$id holds no amount even for the owner"
done
[[ -n "$(amounts "$(kv tool finance space_find '{"kind":"invoices"}' --as-turn-of owner --raw)")" ]] || fail "the owner's agent reads no amount"

CHIEF="$(id_of chief)"
pages=0
for person in dev zoya arjun; do
  mine="$(kv as "$person" rpc avalon.engine.spaces '{}' | jq -r '.spaces[].space')"
  expect_in "$mine" "tasks" "$person has no Tasks"
  for space in "${SPACES[@]}"; do
    kv as "$person" web open "engine/$space" >/dev/null
    if grep -qx "$space" <<<"$mine"; then
      kv as "$person" web wait "$(jq -r '.space.name' <<<"$(kv as "$person" rpc avalon.engine.page "{\"space\":\"$space\"}")")" >/dev/null ||
        fail "$person's $space never loaded"
      eventually off_page "$person" "This Space isn't open to you" || fail "$person has $space but its page is closed"
    else
      kv as "$person" web wait "This Space isn't open to you" >/dev/null || fail "$person's page for $space doesn't say it is closed"
    fi
    no_money "$person's $space" "$(kv as "$person" web snapshot --full)"
    pages=$((pages + 1))
  done
  for at in "${!RECORDS[@]}"; do
    id="${RECORDS[at]}"
    space="$(of_kind "$id")"
    got="$(kv as "$person" rpc avalon.engine.page "{\"space\":\"$space\",\"record\":\"$id\"}" 2>&1 || true)"
    [[ "$got" != *'"minor":'* ]] || fail "$person's $id holds an amount: $(grep -o '"minor":[0-9]*' <<<"$got" | head -1)"
    jq -e '.about.row' >/dev/null 2>&1 <<<"$got" || continue
    kv as "$person" web open "engine/$space?record=$id" >/dev/null
    kv as "$person" web wait "${TITLES[at]}" >/dev/null || fail "$person's page of $id never loaded"
    no_money "$person's page of $id" "$(kv as "$person" web snapshot --full)"
    pages=$((pages + 1))
  done
  kv as "$person" web open "files?doc=D-4" >/dev/null
  kv as "$person" web wait "Chasing money" >/dev/null || fail "$person can't open the playbook"
  no_money "$person's playbook on money" "$(kv as "$person" web snapshot --full)"
  for words in "${WORDS[@]}"; do
    found="$(found_by "$person" "$words")"
    expect_in "$found" '"hits"' "$person's search for \"$words\" gave no answer"
    no_money "$person's search for \"$words\"" "$found"
    [[ "$found" != *'"invoices:'* && "$found" != *'"quotes:'* ]] || fail "$person's search for \"$words\" names an invoice or a quote: $found"
  done
  for ask in '{"kind":"quotes"}' '{"kind":"invoices"}' '{"id":"invoices:1"}' '{"kind":"projects"}'; do
    said="$(kv tool chief space_find "$ask" --as-turn-of "$person" --raw 2>&1 || true)"
    expect_in "$said" "space_find" "$person's agent never answered $ask"
    no_money "$person's agent, asked $ask," "$said"
  done
done
others="[\"$(id_of dev)\",\"$(id_of zoya)\"]"
group="$(jq -nc --arg chief "$CHIEF" --argjson people "$others" --arg title "Lumen sync $RUN" \
  '{title:$title,agentIds:[$chief],personIds:$people,leadAgentId:$chief}')"
GROUP="$(kv as owner rpc avalon.groups.create "$group" | jq -er .chatId)" || fail "couldn't make a group"
said="$(kv tool chief space_find '{"id":"invoices:1"}' --as-turn-of dev --chat "$GROUP" --raw 2>&1 || true)"
expect_in "$said" "space_find" "the group turn never answered"
no_money "a group turn of Dev's" "$said"
pass "$pages pages, ${#WORDS[@]} searches and the agents of Dev, Zoya and Arjun show no amount, quote or invoice"
