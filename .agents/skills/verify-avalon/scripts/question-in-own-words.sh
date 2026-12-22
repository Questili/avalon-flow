#!/usr/bin/env bash
# An agent's question with no choices posts a card answered in the person's own words; an empty
# reply can't be sent, and the words reach the agent's next turn.
source "$(dirname "$0")/lib.sh"
Q="When should the Q3 review happen? $RUN"
WORDS="Thursday morning, $RUN"
out="$(kv tool finance avalon_ask "{\"question\":\"$Q\"}")"
expect_in "$out" '"buttons":["Reply"]' "a question without choices wasn't posted as a words card: $out"
kv as owner web open chat:finance >/dev/null
kv as owner web wait "$Q" >/dev/null || fail "no question card in the owner's chat"
kv as owner web click --name Reply --within "$Q" >/dev/null
card="$(keep card.txt kv as owner web snapshot)"
expect_in "$card" 'textbox "Your answer"' "the card has no box for the answer"
expect_in "$card" 'button "Send" [disabled]' "an empty answer could be sent"
kv as owner web type --name "Your answer" "$WORDS" >/dev/null
kv as owner web click --name Send --within "$Q" >/dev/null
for _ in $(seq 1 20); do [[ -n "$(rows "select 1 from avalon_asks where question = '$Q' and ending = 'answered'")" ]] && break; sleep 0.5; done
expect_row "select 1 from avalon_asks where question = '$Q' and ending = 'answered'" "the answer didn't close the question"
keep agent-prompt.txt kv prompt wait "$WORDS" --timeout 60 >/dev/null || fail "Finance's next turn never got the words"
pass "the words card took a typed answer only, and Finance's next turn got it"
