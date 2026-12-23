#!/usr/bin/env bash
# The seeded invoice is past its day: it waits on the owner, who sees it on Home and in Money, and on
# nobody else. The reminder is a reply in the invoice's own mail thread and goes only on his Send.
source "$(dirname "$0")/lib.sh"
NUMBER="INV/26-27/001"
waits() { kv as "$1" rpc avalon.engine.waits '{}'; }
jq -e --arg n "$NUMBER" '.items[] | select(.recordId == "invoices:1") | .late and .title == $n' >/dev/null <<<"$(waits owner)" ||
  fail "the late invoice doesn't wait on the owner: $(waits owner)"
for person in zoya dev; do
  theirs="$(waits "$person")"
  jq -e 'has("items")' >/dev/null <<<"$theirs" || fail "$person's waiting list never loaded"
  expect_not_in "$theirs" "$NUMBER" "$person's waiting list names the invoice"
done
kv as owner web open home >/dev/null
kv as owner web wait "$NUMBER" >/dev/null || fail "the owner's Home doesn't show the late invoice"
kv as owner web open engine/invoices >/dev/null
eventually on_page owner "$NUMBER Overdue" || fail "Money doesn't say $NUMBER is overdue"
# The invoice's thread: its first sending, made here if no earlier script sent it.
first() { kv mail sent | grep "invoice $NUMBER from Ambermill" | grep -v inReplyTo | tail -1 || true; }
invoice="$(first)"
if [[ -z "$invoice" ]]; then
  "$(dirname "$0")/send-card-once.sh" >/dev/null
  invoice="$(first)"
fi
[[ -n "$invoice" ]] || fail "the invoice was never mailed, so there is no thread to answer in"
thread="$(cut -d' ' -f3 <<<"$invoice")"
# A reply answers the newest message in the thread.
newest="$(kv mail sent | grep "· $thread ·" | tail -1 | cut -d' ' -f1)"
before="$(sent_count)"
BODY="Proof $RUN: a gentle reminder that $NUMBER is past due."
OUT="$(kv tool finance avalon_connection_call "{\"connection\":\"hello@ambermill.example\",\"tool\":\"mail_reply\",\"arguments\":{\"threadId\":\"$thread\",\"body\":\"$BODY\"},\"reason\":\"overdue invoice reminder\"}")"
expect_in "$OUT" "Nothing was sent" "the reminder didn't wait for the owner: $OUT"
kv as owner web open chat:finance >/dev/null
kv as owner web wait "Send this reply" >/dev/null || fail "no reply card in the owner's chat"
kv as owner web click --name Send --within "Send this reply" >/dev/null
sent_one() { [[ "$(sent_count)" == "$((before + 1))" ]]; }
eventually sent_one || fail "Send on the reminder sent $(($(sent_count) - before)) mails"
reply="$(kv mail sent | tail -1)"
expect_in "$reply" "· $thread ·" "the reminder left the invoice's thread"
expect_in "$reply" "inReplyTo $newest" "the reminder doesn't answer the thread's newest mail"
pass "$NUMBER waits on the owner alone; the reminder went once, on his Send, as a reply in thread $thread"
