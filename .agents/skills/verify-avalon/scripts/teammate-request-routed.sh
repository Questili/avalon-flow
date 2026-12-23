#!/usr/bin/env bash
# Zoya asks the Chief of staff for something Finance handles. While the owner has the pair
# restricted, nothing goes to Finance and the Chief of staff is told the owner can lift it. With
# it lifted, her own words reach Finance in her chat with it, at her access, with no card for the
# owner; asked again, it goes straight there once more. The owner's chat never holds her words.
source "$(dirname "$0")/lib.sh"
q() { kv db "$1" | tail -n +2 | tail -1; }
ZOYA="$(q "select person_id from avalon_people where display_name = 'Zoya Sheikh'")"
FIN="$(q "select agent_id from avalon_leads where name = 'Finance'")"
in_chat() { q "select count(*) from avalon_messages m join avalon_chats c on c.org_id = m.org_id and c.chat_id = m.chat_id where c.direct_key = '$1' and m.body like '%$2%'"; }
pair() { printf '{"a":{"kind":"person","personId":"%s"},"b":{"kind":"agent","agentId":"%s"},"restricted":%s}' "$ZOYA" "$FIN" "$1"; }
trap 'kv as owner rpc avalon.reach.set "$(pair false)" >/dev/null 2>&1 || true' EXIT
# Start where she may not message Finance.
kv as owner rpc avalon.reach.set "$(pair true)" >/dev/null

BARRED="Proof b$RUN: what did we bill Orbit Dental last quarter?"
out="$(kv tool chief avalon_hand_off '{"to":"Finance","request":"Hers to answer.","wantsAnswer":false}' --as-turn-of zoya --say "$BARRED" 2>&1 || true)"
expect_not_in "$out" "avalon_hand_off: ok" "the hand-off went through while the pair is restricted: $out"
expect_in "$out" "the owner can lift it" "the Chief of staff wasn't told the owner can lift it: $out"
[[ "$(in_chat "$ZOYA:$FIN" "Proof b$RUN")" == 0 ]] || fail "her request reached Finance while the pair is restricted"

kv as owner rpc avalon.reach.set "$(pair false)" >/dev/null
ASK="Proof r$RUN: what did we bill Orbit Dental last quarter?"
out="$(kv tool chief avalon_hand_off '{"to":"Finance","request":"Hers to answer.","wantsAnswer":false}' --as-turn-of zoya --say "$ASK")"
expect_in "$out" "avalon_hand_off: ok" "the hand-off was refused: $out"
expect_in "$out" '"passed":true' "her request didn't go straight to Finance: $out"
[[ "$(in_chat "$ZOYA:$FIN" "Proof r$RUN")" == 1 ]] || fail "her request didn't reach Finance once"
origin="$(q "select json_extract(json, '\$.origin.personId') from avalon_events where agent_id = '$FIN' and event_id like 'forward-%' order by received_at desc limit 1")"
[[ "$origin" == "$ZOYA" ]] || fail "Finance's wake-up isn't marked as passed on for Zoya: $origin"
kv as zoya web open chat:finance >/dev/null
kv as zoya web wait "Proof r$RUN" >/dev/null || fail "her words never showed in her chat with Finance"
expect_in "$(kv as zoya web snapshot)" "Passed on from your chat with Chief of staff" "her chat with Finance doesn't say it was passed on"

AGAIN="Proof s$RUN: and the quarter before?"
out="$(kv tool chief avalon_hand_off '{"to":"Finance","request":"Hers again.","wantsAnswer":false}' --as-turn-of zoya --say "$AGAIN")"
expect_in "$out" '"passed":true' "the second request didn't go straight to Finance: $out"
[[ "$(in_chat "$ZOYA:$FIN" "Proof s$RUN")" == 1 ]] || fail "the second request didn't reach Finance once"
kv as owner web open chat:chief >/dev/null
owner="$(kv as owner web snapshot)"
expect_not_in "$owner" "Proof r$RUN" "the owner's chat shows her first request"
expect_not_in "$owner" "Proof s$RUN" "the owner's chat shows her second request"
expect_not_in "$owner" "asked for something Finance handles" "the owner was asked about a request she may make"
pass "restricted, Zoya's request reached no one and the owner can lift it; lifted, it reached Finance at her access twice with no card for the owner"
