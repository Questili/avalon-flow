#!/usr/bin/env bash
# Zoya's request to Rhea stays under Needs you while Rhea asks Zoya about something else; one
# leaves once Rhea's answer goes back to Zoya.
source "$(dirname "$0")/lib.sh"
# Every open one: a request an earlier run left is older, and the oldest closes first.
waiting() {
  rows "select count(*) from avalon_waiting w
    join avalon_messages m on m.org_id = w.org_id and m.message_id = w.message_id
    join avalon_people z on z.org_id = m.org_id and z.person_id = json_extract(m.relay_json, '$.personId')
    where z.display_name = 'Zoya Sheikh' and w.person_id = 'kin-default-owner' and w.resolved_at is null"
}
out="$(kv tool chief avalon_relay "{\"to\":\"Rhea Kapoor\",\"text\":\"Can tasks:2 wait until Monday? $RUN\"}" --as-turn-of zoya)"
expect_in "$out" "avalon_relay: ok" "Zoya's request was refused: $out"
kv as owner web open home >/dev/null
kv as owner web wait "$RUN" >/dev/null || fail "Zoya's request isn't under Needs you"
before="$(waiting)"
out="$(kv tool chief avalon_relay '{"to":"Zoya Sheikh","text":"Rhea would like to see the brand guide before lunch. Is that possible?"}' --as-turn-of owner --say "Ask Zoya if I can see the brand guide before lunch")"
expect_in "$out" "avalon_relay: ok" "Rhea's question was refused: $out"
[[ "$(waiting)" == "$before" ]] || fail "asking Zoya something else closed a request of hers ($before open, then $(waiting))"
kv as owner web open home >/dev/null
kv as owner web wait "$RUN" >/dev/null || fail "asking Zoya something else took her request off Needs you"
out="$(kv tool chief avalon_relay '{"to":"Zoya Sheikh","text":"Yes, Monday is fine."}' --as-turn-of owner --say "Tell Zoya Monday is fine")"
expect_in "$out" "avalon_relay: ok" "Rhea's answer was refused: $out"
[[ "$(waiting)" == "$((before - 1))" ]] || fail "Rhea's answer didn't close one request ($before open, then $(waiting))"
pass "Zoya's request waited while Rhea asked her something else, and one closed when the answer went back"
