#!/usr/bin/env bash
# On the web the owner makes an invoice from a quote, issues it, records what came in twice, and it
# is paid. A second invoice from the same quote, money on a draft and more money than is owed are
# all refused, and Zoya, who has no role in Money, opens none of it.
source "$(dirname "$0")/lib.sh"
FOR="Proof $RUN booking site"
quote="$(added owner quotes "{\"what\":\"$FOR\",\"client\":\"clients:1\",\"typed_total\":{\"minor\":11800000,\"currency\":\"INR\"}}")"
panel() {
  kv as owner web open "engine/invoices?record=$1" >/dev/null
  eventually on_page owner "What happened" || fail "$1 never opened"
}
row() { record owner invoices "$1" | jq -er ".about.row$2"; }
owed() { record owner invoices "$1" | jq -er '[.blocks[] | select(._tag == "record")][0].row.cells.owed.amounts[0].minor'; }
paying() {
  echo "[{\"do\":\"add\",\"kind\":\"payments\",\"with\":{\"invoice\":\"$invoice\",\"how\":\"money received\",\"amount\":{\"minor\":$1,\"currency\":\"INR\"},\"paid_on\":\"$(day 0)\"}}]"
}

panel "$quote"
kv as owner web click --name "More for Lumen Grove Clinics · $FOR" >/dev/null || fail "$quote has no menu"
kv as owner web click --name "Make invoice" --role menuitem >/dev/null || fail "$quote offers no Make invoice"
made() { record owner invoices "$quote" | jq -er '.blocks[] | select(.id == "linked.invoices.quote") | .rows[0].id'; }
eventually made || fail "$quote made no invoice"
invoice="$(made)"
# The draft shares the quote's title, so its row says Draft instead of repeating that title.
expect_in "$(kv as owner web snapshot --full)" "More for Lumen Grove Clinics · $FOR" "$quote lost its name"
kv as owner web click --name "Draft Rhea Kapoor ₹1,18,000" --role button >/dev/null ||
  fail "$quote's page doesn't list its draft invoice"
eventually on_page owner "record=${invoice/:/%3A}" || fail "$quote's draft didn't open $invoice"
[[ "$(row "$invoice" .stage)" == draft ]] || fail "$invoice didn't start as a draft"
refused owner "[{\"do\":\"move\",\"id\":\"$quote\",\"by\":\"make_invoice\"}]" "This was already made." "$quote made a second invoice"
refused owner "$(paying 100)" "Issue the invoice before recording money on it." "the draft $invoice took a payment"

expect_in "$(kv as owner web snapshot)" "More for Lumen Grove Clinics · $FOR" "$invoice doesn't say what it is for"
kv as owner web click --name "Issue" --role button >/dev/null || fail "the draft offers no Issue"
kv as owner web wait "Issued on" >/dev/null
kv as owner web click --name "Issue" --role button >/dev/null
kv as owner web wait "Record payment" >/dev/null || fail "$invoice was issued and offers no Record payment"
number="$(row "$invoice" .title)"
[[ "$number" == INV/* ]] || fail "issued, $invoice has no number of its own: $number"
[[ "$(owed "$invoice")" == 11800000 ]] || fail "$number owes $(owed "$invoice"), not the quote's total"
refused owner "$(paying 11800001)" "more than" "$number took more than it was owed"
acted owner "$(paying 5000000)" >/dev/null
[[ "$(owed "$invoice")" == 6800000 ]] || fail "after a part payment $number owes $(owed "$invoice")"

# The rest through the form, which suggests what is left.
kv as owner web wait "₹68,000" >/dev/null || fail "$number's open page doesn't show what is left"
kv as owner web click --name "Record payment" >/dev/null
kv as owner web wait "Paid on" >/dev/null || fail "Record payment opened no form"
expect_in "$(kv as owner web snapshot)" '"Amount (INR)": "68000"' "the form doesn't suggest what is left"
kv as owner web click --name "Add" --role button >/dev/null
owes_nothing() { [[ "$(owed "$invoice")" == 0 ]]; }
eventually owes_nothing || fail "paid in full, $number still owes $(owed "$invoice")"
[[ "$(row "$invoice" .done)" == true ]] || fail "$number isn't done once it is paid"
kv as owner web open engine/invoices >/dev/null
in_paid() {
  kv as owner web snapshot --full | awk -v number="$number" '
    /heading "/ { paid = /heading "Paid / }
    paid && index($0, number) { found = 1 }
    END { exit !found }'
}
eventually in_paid || fail "Money's Paid list doesn't show $number"

for id in "$quote" "$invoice"; do cant_open zoya invoices "$id"; done
expect_not_in "$(found_by zoya "$RUN")" "$RUN" "Zoya's search finds the owner's invoice"
pass "$quote became $number once; a draft took no money; ₹50,000 then ₹68,000 paid it; Zoya can't open or find it"
