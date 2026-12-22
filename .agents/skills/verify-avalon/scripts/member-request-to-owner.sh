#!/usr/bin/env bash
# In Zoya's turn, Chief of staff carries her request to the owner (avalon_relay); it waits in the owner's chat.
source "$(dirname "$0")/lib.sh"
TITLE="$(kv db "select title from avalon_records where key = 'W-3'" | tail -1)"
TEXT="Proof $RUN: I'm on leave 7 to 12 December. Can W-3 move, or go to someone else?"
SHOWN="Proof $RUN: I'm on leave 7 to 12 December. Can $TITLE move, or go to someone else?"
OUT="$(kv tool chief avalon_relay "{\"to\":\"Rhea Kapoor\",\"text\":\"$TEXT\"}" --as-turn-of zoya)"
expect_in "$OUT" "avalon_relay: ok" "avalon_relay from Zoya's chat was refused: $OUT"
kv as owner web open chat:chief >/dev/null
kv as owner web wait "$SHOWN" >/dev/null || fail "Zoya's request never showed in the owner's chat"
# This run's message, named as hers (earlier runs' lines stay in the same chat).
# In a direct chat with Chief of staff, the header already names the carrier so the bubble says "Sent by <person>".
line="$(kv as owner web snapshot | grep -F "Proof $RUN:" | head -1)"
expect_in "$line" "Sent by Zoya Sheikh" "the owner's chat doesn't say who asked: $line"
pass "Zoya's request reached the owner's chat, quoted as hers"
