#!/usr/bin/env bash
# A teammate gets one notice of a late task, in their bell. For the Chief's own late task its
# asker is told, once. Another pass repeats neither. Moving the teammate's due day tells them again.
source "$(dirname "$0")/lib.sh"
ARJUN="$(id_of arjun)"
due="$(day -1)"
# One call makes both, so no pass runs between them.
said="$(agent_does chief "[
  {\"do\":\"add\",\"kind\":\"tasks\",\"with\":{\"what\":\"Invented poster $RUN\",\"owner\":\"Arjun Rao\",\"due\":\"$due\"}},
  {\"do\":\"add\",\"kind\":\"tasks\",\"with\":{\"what\":\"Invented brochure $RUN\",\"owner\":\"Chief of staff\",\"due\":\"$due\"}}
]" --as-turn-of owner)"
saved() { jq -er --argjson at "$1" '.response.result.structuredContent.saved[$at].id' <<<"$said" || fail "couldn't make the late tasks: $said"; }
his="$(saved 0)"
agents="$(saved 1)"
count() { rows "$1" | tail -1; }
told() { count "select count(*) from avalon_pulse_told where fact_key like 'space_wait:tasks:$1:due:%' and person_id = '$ARJUN'"; }
notices() {
  count "select count(*) from avalon_bell where person_id = '$ARJUN' and records_json = '[\"$his\"]' and wait is not null"
}
asker_told() { count "select count(*) from avalon_bell where about = '$agents:late'"; }
is() { [[ "$("${@:2}")" == "$1" ]]; }
eventually --for 90 is 1 told "$his" || fail "Arjun's late $his wasn't told to him"
eventually is 1 notices || fail "$his reached Arjun's bell $(notices) times, not once"
[[ "$(in_bell arjun "Invented poster $RUN" "Was due")" == 1 ]] || fail "Arjun's bell doesn't show it: $(bell arjun)"
in_no_chat "Invented poster $RUN"
eventually --for 90 is 1 asker_told || fail "Rhea heard $(asker_told) times, not once, that the Chief's $agents is late"

# One more late task of Arjun's makes another pass run and tell something: the first two stay quiet.
canary="$(added owner tasks "{\"what\":\"Invented canary $RUN\",\"owner\":\"$ARJUN\",\"due\":\"$due\"}")"
eventually --for 90 is 1 told "$canary" || fail "no pass ran after the change"
is 1 told "$his" || fail "$his was told again on the next pass"
is 1 notices || fail "Arjun got a second notice for unchanged $his"
is 1 asker_told || fail "Rhea was told again that $agents is late"

# Its due day moves: news again, told once more.
moved="$(agent_does chief "[{\"do\":\"edit\",\"id\":\"$his\",\"with\":{\"due\":\"$(day -2)\"}}]" --as-turn-of owner)"
expect_in "$moved" '"ok":true' "couldn't move $his's due day"
eventually --for 90 is 2 told "$his" || fail "moving $his's due day didn't tell Arjun again"
eventually is 2 notices || fail "moving $his's due day gave $(notices) notices in all, not two"
[[ "$(in_bell arjun "Invented poster $RUN" "Was due")" == 1 ]] || fail "the older notice stayed in his bell beside the newer"
pass "$his reached Arjun's bell once and the Chief's late $agents reached its asker once; no repeats; one more notice when $his moved"
