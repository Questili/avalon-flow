#!/usr/bin/env bash
# The owner prints the seeded invoice; Finance finds the PDF on it and proposes a mail with it. Her
# Send sends exactly one, with that PDF; a second confirm sends nothing, and neither does Zoya's.
source "$(dirname "$0")/lib.sh"
SUBJECT="Proof $RUN: invoice INV/26-27/001 from Ambermill"
kv as owner rpc avalon.engine.print '{"space":"invoices","record":"invoices:1"}' | jq -e '.saved and .bytes > 0' >/dev/null ||
  fail "the invoice didn't print onto its own page"
found="$(kv tool finance space_find '{"id":"invoices:1"}' --raw)"
file="$(grep -o 'INV-26-27-001.pdf (F-[0-9]*)' <<<"$found" | head -1 | grep -o 'F-[0-9]*' || true)"
[[ -n "$file" ]] || fail "Finance doesn't see the PDF on the invoice: $found"
before="$(sent_count)"
OUT="$(kv tool finance avalon_connection_call "{\"connection\":\"hello@ambermill.example\",\"tool\":\"mail_send\",\"arguments\":{\"to\":[\"anita@orbitdental.example\"],\"subject\":\"$SUBJECT\",\"body\":\"Hi Anita, the retainer invoice is attached. Rhea\",\"attachments\":[\"$file\"]},\"reason\":\"owner asked to send the invoice\"}")"
expect_in "$OUT" "Nothing was sent" "the call didn't wait for the owner: $OUT"
[[ "$(sent_count)" == "$before" ]] || fail "mail went out before the owner confirmed"
card="$(card_id "$SUBJECT")"
[[ -n "$card" ]] || fail "no card holds the mail"
confirm() {
  kv as "$1" rpc avalon.widgets.act "{\"widgetId\":\"$card\",\"revision\":$(card_revision "$card"),\"actionId\":\"choose\",\"value\":\"option-1\",\"clientActionId\":\"$2-$RUN\"}" 2>&1 || true
}
hers="$(confirm zoya zoya)"
expect_in "$hers" "AvalonChatError" "Zoya could confirm the owner's mail"
[[ "$(sent_count)" == "$before" ]] || fail "Zoya's confirm sent the mail"
kv as owner web open chat:finance >/dev/null
kv as owner web wait "$SUBJECT" >/dev/null || fail "no card in the owner's chat"
kv as owner web click --name Send --within "$SUBJECT" >/dev/null
sent_one() { [[ "$(sent_count)" == "$((before + 1))" ]]; }
eventually sent_one || fail "Send sent $(($(sent_count) - before)) mails, not 1"
sent="$(kv mail sent --json | jq -c --arg s "$SUBJECT" '[.[] | select(.subject == $s)]')"
jq -e 'length == 1 and (.[0].attachments | tostring | contains("INV-26-27-001.pdf"))' >/dev/null <<<"$sent" ||
  fail "the mail that went isn't the one on the card, with its PDF: $sent"
# Once the card says it went: a tap while it still changes is refused as late, which proves less.
settled() { [[ "$(rows "select json_extract(state_json, '$.send.outcome.state') from avalon_widgets where widget_id = '$card'")" == sent ]]; }
eventually settled || fail "the card never said the mail went"
again="$(confirm owner second)"
expect_in "$again" "was answered" "a second confirm wasn't refused as answered"
sleep 2
sent_one || fail "a second confirm sent again ($again)"
pass "one tap on Send sent one mail with the invoice's PDF; Zoya's confirm and a second one sent nothing (${again#avalon-verify: })"
