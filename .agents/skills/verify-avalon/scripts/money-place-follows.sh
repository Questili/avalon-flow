#!/usr/bin/env bash
# Zoya has Money open while the owner switches her Money place on, then off: the open page follows each way without her navigating, and off reads as Money's one refusal.
source "$(dirname "$0")/lib.sh"
ZOYA="$(kv people | awk '$1 == "zoya" { print $NF }')"
had="$(kv db "select sees_money from avalon_people where person_id = '$ZOYA'" | tail -1)"
place() { kv as owner rpc avalon.people.setPlaces "{\"personId\":\"$ZOYA\",\"money\":$1}" >/dev/null; }
trap 'place "$([[ $had == 1 ]] && echo true || echo false)"' EXIT
place false
kv as zoya web open money >/dev/null
kv as zoya web wait "Money isn't on for you" >/dev/null || fail "Zoya, Money off, isn't told Money isn't hers"
place true
kv as zoya web wait "Figures shared with you and from your projects." >/dev/null || fail "Zoya's open Money page stays refused after the owner switched it on"
place false
kv as zoya web wait "Money isn't on for you" >/dev/null || fail "Zoya's open Money page keeps its figures after the owner switched it off"
closed="$(kv as zoya web snapshot)"
expect_not_in "$closed" "Figures shared with you and from your projects." "Zoya still sees the team summary after removal"
expect_not_in "$closed" "Reports" "Zoya still sees Reports after removal"
# Whichever read is refused first, the refusal is Money's one sentence: never a space's, the old owner-only one, or a load failure.
expect_in "$closed" "Owners keep Money and decide who sees it." "the refusal doesn't say who decides"
for other in "This space isn't open to you" "Only owners can open this" "Couldn't load" "Check your connection" "Retry"; do
  expect_not_in "$closed" "$other" "Zoya's refusal reads \"$other\""
done
pass "Zoya's open Money page follows the owner's switch on and off without navigating"
