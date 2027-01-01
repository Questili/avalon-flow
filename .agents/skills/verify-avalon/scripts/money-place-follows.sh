#!/usr/bin/env bash
# Zoya has Invoices open while the owner gives her a role in it, then takes it away: the open page
# follows each way without her navigating, and without the role it says only that it isn't hers.
source "$(dirname "$0")/lib.sh"
trap 'role zoya invoices bookkeeper false' EXIT
role zoya invoices bookkeeper false
kv as zoya web open engine/invoices >/dev/null
CLOSED="This Space isn't open to you"
kv as zoya web wait "$CLOSED" >/dev/null || fail "Zoya, with no role in Invoices, isn't told it isn't hers"
role zoya invoices bookkeeper true
kv as zoya web wait "INV/26-27/001" >/dev/null || fail "Zoya's open page stays refused after the owner gave her the role"
expect_in "$(kv as zoya web snapshot --full)" "47,200" "Zoya's role shows no amount"
role zoya invoices bookkeeper false
kv as zoya web wait "$CLOSED" >/dev/null || fail "Zoya's open page keeps its figures after the owner took the role away"
closed="$(kv as zoya web snapshot --full)"
for left in "INV/26-27/001" "47,200" "Couldn't load" "internet connection" "didn't answer"; do
  expect_not_in "$closed" "$left" "Zoya's closed page still reads \"$left\""
done
pass "Zoya's open Invoices follows the owner giving and taking the role, without navigating"
