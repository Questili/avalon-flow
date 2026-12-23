#!/usr/bin/env bash
# A save of many either all lands or none does: Finance files two invoices, the second refused, and
# nothing is saved, the answer naming which one; what is owed on Money doesn't move. The same holds
# when the company's own rule refuses the second. Then one call drops two tasks, and Tasks shows
# neither.
source "$(dirname "$0")/lib.sh"
TITLE="Proof b$RUN"
owed() {
  kv as owner web open engine/invoices >/dev/null
  kv as owner web wait "Owed" >/dev/null || fail "Money never loaded"
  kv as owner web snapshot | grep -A1 'heading "Owed"' | tail -1
}
nothing_saved() { [[ "$(found_by owner "$TITLE" | jq '.hits | length')" == 0 ]] || fail "$1 left something saved"; }
before="$(owed)"
expect_in "$before" "₹" "Money shows no amount owed to compare with"
invoice() { echo "{\"do\":\"add\",\"kind\":\"invoices\",\"with\":{\"what\":\"$TITLE $1\",\"client\":\"clients:1\",\"typed_total\":\"$2\"}}"; }
out="$(agent_does finance "[$(invoice first 1200),$(invoice second -500)]" --as-turn-of owner)"
expect_in "$out" "Command 2" "the refused invoice isn't named: $out"
nothing_saved "an amount below zero"
# An invoice that is fine and money on a draft, which the invoices' own rule refuses.
draft="$(added owner invoices '{"what":"Draft to pay","client":"clients:1","typed_total":{"minor":100000,"currency":"INR"}}')"
refused owner "[{\"do\":\"add\",\"kind\":\"invoices\",\"with\":{\"what\":\"$TITLE third\",\"client\":\"clients:1\",\"typed_total\":{\"minor\":100000,\"currency\":\"INR\"}}},{\"do\":\"add\",\"kind\":\"payments\",\"with\":{\"invoice\":\"$draft\",\"how\":\"money received\",\"amount\":{\"minor\":100,\"currency\":\"INR\"},\"paid_on\":\"$(day 0)\"}}]" \
  '"step":1' "a payment on a draft was taken"
nothing_saved "a payment on a draft"
[[ "$(owed)" == "$before" ]] || fail "what is owed moved after refused calls: $before, now $(owed)"

out="$(agent_does chief "[{\"do\":\"add\",\"kind\":\"tasks\",\"with\":{\"what\":\"$TITLE task one\"}},{\"do\":\"add\",\"kind\":\"tasks\",\"with\":{\"what\":\"$TITLE task two\"}}]" --as-turn-of owner)"
ids=($(jq -r '.response.result.structuredContent.saved[]?.id' <<<"$out"))
[[ ${#ids[@]} == 2 ]] || fail "Chief of staff couldn't make the two tasks: $out"
kv as owner web open engine/tasks >/dev/null
kv as owner web wait "$TITLE task two" >/dev/null || fail "the owner's Tasks never showed them"
out="$(agent_does chief "[{\"do\":\"move\",\"id\":\"${ids[0]}\",\"by\":\"drop\"},{\"do\":\"move\",\"id\":\"${ids[1]}\",\"by\":\"drop\"}]" --as-turn-of owner)"
expect_in "$out" '"ok":true' "one call couldn't drop both: $out"
eventually off_page owner "Mark done: $TITLE task" || fail "a dropped task still shows on the open Tasks"
for id in "${ids[@]}"; do [[ "$(record owner tasks "$id" | jq -r .about.row.stage)" == dropped ]] || fail "$id isn't dropped"; done
pass "a refused command saved nothing and was named, twice; one call dropped both tasks"
