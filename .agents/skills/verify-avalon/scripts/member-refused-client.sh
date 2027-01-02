#!/usr/bin/env bash
# Arjun, with no role in Clients, opens a client by its link: he is told the Space isn't open to him
# and who can open it, never a connection problem, with no way to try again and nobody named. Given
# a role, the same link opens the client.
source "$(dirname "$0")/lib.sh"
trap 'role arjun clients sales false' EXIT
role arjun clients sales false
kv as arjun web open "engine/clients?record=clients:2" >/dev/null
kv as arjun web wait "This Space isn't open to you" >/dev/null || fail "Arjun's refusal doesn't say Clients isn't his"
seen="$(kv as arjun web snapshot --full)"
expect_in "$seen" "An owner can open it to you." "Arjun isn't told who can open it"
expect_in "$seen" 'button "Ask"' "Arjun can't ask for it"
for wrong in "Couldn't load" "internet connection" "didn't answer" "Try again" "Retry" "Orbit Dental"; do
  expect_not_in "$seen" "$wrong" "the refusal"
done
expect_not_in "$(kv as arjun rpc avalon.engine.spaces '{}')" '"space":"clients"' "his list of Spaces names Clients"
cant_open arjun clients clients:2
role arjun clients sales true
kv as arjun web open "engine/clients?record=clients:2" >/dev/null
kv as arjun web wait 'Orbit Dental Care' >/dev/null || fail "given the role, Arjun still can't open the client"
pass "without a role Arjun is told who can open Clients and nothing else; with it the same link opens Orbit Dental Care"
