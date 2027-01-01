#!/usr/bin/env bash
# Meera, a co-owner outside the owner's chat with Finance, opens its mail card from Notifications,
# types who it goes to and saves. The card, its row and the owner's chat all show that address.
source "$(dirname "$0")/lib.sh"
SUBJECT="Proof $RUN: November invoice"
FIRST="anita@orbitdental.example"
SAVED="accounts.$RUN@orbitdental.example"
kv tool finance avalon_connection_call "{\"connection\":\"hello@ambermill.example\",\"tool\":\"mail_send\",\"arguments\":{\"to\":[\"$FIRST\"],\"subject\":\"$SUBJECT\",\"body\":\"The invoice is attached.\"},\"reason\":\"owner asked\"}" >/dev/null
kv as meera web open home >/dev/null
kv as meera web wait "$SUBJECT" >/dev/null || fail "the mail isn't on Meera's Notifications"
open_card() { kv as meera web click --name "To $FIRST $SUBJECT" >/dev/null; }
open_card || fail "the mail's row doesn't open its card"
kv as meera web click --name More >/dev/null
kv as meera web click --name Edit --role menuitem >/dev/null
kv as meera web type --name To "$SAVED" >/dev/null
kv as meera web click --name More >/dev/null
kv as meera web click --name Save --role menuitem >/dev/null
saved_shown() { [[ "$(kv as meera web snapshot)" == *"Edited by you"*"To: $SAVED"* ]]; }
eventually saved_shown || fail "the card on Notifications doesn't show the address Meera saved"
card="$(keep card.txt kv as meera web snapshot)"
expect_not_in "$card" "This card changed" "the card shows an error after a save that worked"
expect_not_in "$card" "$FIRST" "the card still names the address from before"
kv as meera web click --name Close >/dev/null
row_shown() { [[ "$(kv as meera web snapshot)" == *"To $SAVED"* ]]; }
eventually row_shown || fail "the row on Notifications still names the address from before"
kv as owner web open chat:finance >/dev/null
kv as owner web wait "$SAVED" >/dev/null || fail "the owner's chat doesn't show the address Meera saved"
expect_not_in "$(kv mail sent)" "$SUBJECT" "a save sent the mail"
pass "what Meera saved on Notifications shows there, on its row and in the owner's chat; nothing was sent"
