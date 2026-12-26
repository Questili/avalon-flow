#!/usr/bin/env bash
# The owner sets a goal that Plans then lists, and records an advance from Orbit Dental that pays part
# of its invoice, once. Members can do neither.
source "$(dirname "$0")/lib.sh"
GOAL="Ship two pilots $RUN"
goal="$(added owner goals "{\"what\":\"$GOAL\",\"counts\":\"typed by hand\",\"target_number\":2,\"due\":\"$(day 45)\"}")"
kv as owner web open engine/plans >/dev/null
kv as owner web wait "$GOAL" >/dev/null || fail "Plans doesn't list the new goal"
for person in zoya dev; do
  refused "$person" "[{\"do\":\"add\",\"kind\":\"goals\",\"with\":{\"what\":\"Not mine $RUN\",\"counts\":\"typed by hand\",\"target_number\":1,\"due\":\"$(day 9)\"}}]" \
    "Not found." "$person could set a goal"
  cant_open "$person" plans "$goal"
done

INVOICE=invoices:1
owed() { record owner invoices "$INVOICE" | jq -r '[.blocks[] | select(._tag == "record")][0].row.cells.owed.amounts[0].minor // 0'; }
before="$(owed)"
[[ "$before" -gt 100000 ]] || fail "$INVOICE owes $before, too little to take an advance off"
advance="$(added owner advances "{\"client\":\"clients:2\",\"amount\":{\"minor\":100000,\"currency\":\"INR\"},\"paid_on\":\"$(day 0)\",\"towards\":\"Advance $RUN\"}")"
use="[{\"do\":\"add\",\"kind\":\"payments\",\"with\":{\"invoice\":\"$INVOICE\",\"how\":\"from advance\",\"advance\":\"$advance\",\"amount\":{\"minor\":100000,\"currency\":\"INR\"},\"paid_on\":\"$(day 0)\"}}]"
refused zoya "$use" "Not found." "Zoya could set an advance against an invoice"
paid="$(acted owner "$use")"
[[ "$(owed)" == $((before - 100000)) ]] || fail "after the advance $INVOICE owes $(owed), not $((before - 100000))"
again="${use/\"minor\":100000/\"minor\":90000}"
refused owner "$again" "That exceeds the remaining advance or uses another currency." "the same advance paid twice"
[[ "$(owed)" == $((before - 100000)) ]] || fail "the refused second use still changed what $INVOICE owes"
# On its page the owner sees where the money came from.
kv as owner web open "engine/invoices?record=$INVOICE" >/dev/null
kv as owner web wait "From advance" >/dev/null || fail "$INVOICE's page doesn't show the payment from the advance"
acted owner "[{\"do\":\"reverse\",\"id\":\"$paid\"}]" >/dev/null
[[ "$(owed)" == "$before" ]] || fail "taking the payment back left $INVOICE owing $(owed), not $before"
pass "Plans lists \"$GOAL\"; $advance paid part of $INVOICE once and was taken back; Zoya and Dev refused"
