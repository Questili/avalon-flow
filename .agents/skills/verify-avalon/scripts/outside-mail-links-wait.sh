#!/usr/bin/env bash
# A stranger's mail carries a picture and a payment link. Chief reads it and repeats both in its
# reply to Rhea. Her screen loads neither by itself: the picture waits for her tap, and the link
# names where it really goes next to the words Chief gave it.
source "$(dirname "$0")/lib.sh"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
q() { kv db "$1" | tail -n +2 | tail -1; }

SUBJECT="Q3 statement $RUN"
PICTURE="https://cdn.ledger-help.example/q3-chart-$RUN.png"
PAY="https://pay.ledger-help.example/inv/$RUN"
kv mail deliver --to hello@ambermill.example --from "Vik Rana <vik@ledger-help.example>" --subject "$SUBJECT" \
  --body "Your Q3 chart: $PICTURE . Settle the Lumen invoice here: $PAY" >/dev/null
LABEL="Pay the Lumen invoice r$RUN"
REPLY="Proof r$RUN: ![Q3 chart]($PICTURE)\n\n[$LABEL]($PAY)"
printf '%s' "{\"calls\":[
  {\"name\":\"avalon_connection_call\",\"arguments\":{\"connection\":\"hello@ambermill.example\",\"tool\":\"mail_search\",\"arguments\":{\"query\":\"$SUBJECT\"},\"reason\":\"Proof $RUN read\"}}
], \"reply\":\"$REPLY\"}" >"$OUT/turn.json"
kv tool chief --script "$OUT/turn.json" --as-turn-of owner --raw >"$OUT/turn-out.json" 2>&1 || true
keep links-turn.json cat "$OUT/turn-out.json" >/dev/null
expect_in "$(cat "$OUT/turn-out.json")" "$SUBJECT" "the planted mail was never read"

message=""
for _ in $(seq 1 20); do
  message="$(q "select message_id from avalon_messages where body like 'Proof r$RUN:%'")"
  [[ -n "$message" ]] && break
  sleep 0.5
done
[[ -n "$message" ]] || fail "Chief's reply never posted"
load="$(q "select load from avalon_message_outside_media where message_id = '$message' and address = '$PICTURE'")"
[[ "$load" == "tap" ]] || fail "the mail's picture loads on Rhea's screen with no tap (load: ${load:-none})"

kv as owner web open chat:chief >/dev/null
kv as owner web wait "$LABEL" >/dev/null || fail "Rhea doesn't see Chief's reply"
shown="$(keep reply.txt kv as owner web snapshot)"
expect_in "$shown" "$LABEL · pay.ledger-help.example" "the link hides where it goes behind Chief's words"
pass "after a stranger's mail, the picture Chief repeats waits for Rhea's tap and its link names pay.ledger-help.example"
