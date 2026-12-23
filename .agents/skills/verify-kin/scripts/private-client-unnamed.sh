#!/usr/bin/env bash
# The owner keeps a client to owners. Zoya, who works with clients, asks her agent for it by id and
# by name: every answer is the one a client nobody has gets, and its name reaches no tool, search or
# page of hers. The same tools still work on a client she sees.
source "$(dirname "$0")/lib.sh"
CANARY="Canary $RUN Private Co"
ID="$(added owner clients "{\"name\":\"$CANARY\",\"private\":\"yes\"}")"
SEEN="$(added owner clients "{\"name\":\"Open $RUN Co\"}")"
find_it() { kv tool chief space_find "$1" --as-turn-of zoya --raw 2>&1 || true; }
log() { agent_does chief "[{\"do\":\"add\",\"kind\":\"touches\",\"with\":{\"client\":\"$1\",\"how\":\"call\",\"at\":\"$(day 0)\",\"note\":\"Proof $RUN call\"}}]" --as-turn-of zoya; }
same() { # <label> <answer for the hidden one> <its words> <answer for a missing one> <its words>
  local hidden="${2//$3/IT}" missing="${4//$5/IT}"
  hidden="$(jq -c '.response.result | {isError, text: .content[0].text}' <<<"$hidden")"
  missing="$(jq -c '.response.result | {isError, text: .content[0].text}' <<<"$missing")"
  [[ -n "$hidden" && "$hidden" == "$missing" ]] || fail "$1 answers unlike one nobody has: $hidden vs $missing"
}
same "its id" "$(find_it "{\"id\":\"$ID\"}")" "$ID" "$(find_it '{"id":"clients:999"}')" "clients:999"
hidden="$(log "$ID")"
same "logging a call on it" "$hidden" "$ID" "$(log clients:999)" "clients:999"
expect_in "$hidden" 'Nothing was saved. Not found.' "a call was logged on the private client"
listed="$(find_it '{"kind":"clients"}')"
expect_in "$listed" "Open $RUN Co" "Zoya's agent lists no clients at all"
named="$(find_it "{\"kind\":\"clients\",\"search\":\"Canary $RUN\"}")"
for out in "$listed" "$named"; do
  expect_not_in "$out" "$CANARY" "a tool in Zoya's turn named the private client"
  expect_not_in "$out" "$ID\"" "a tool in Zoya's turn gave the private client's id"
done
expect_not_in "$(found_by zoya "Canary $RUN")" "$ID" "Zoya's search finds it"
cant_open zoya clients "$ID"
kv as zoya web open engine/clients >/dev/null
kv as zoya web wait "Open $RUN Co" >/dev/null || fail "Zoya's Clients never loaded"
expect_not_in "$(kv as zoya web snapshot --full)" "$CANARY" "Zoya's Clients page shows it"
expect_in "$(log "$SEEN")" '"ok":true' "a call on a client Zoya sees was refused"
record owner clients "$ID" >/dev/null
pass "a private client answers Zoya's tools, search and pages exactly as one nobody has; a client she sees still takes her call"
