#!/usr/bin/env bash
# The seeded invoice is past its day: it waits on the owner, who sees it on Home and in Money, and on
# nobody else. The reminder is a reply in the invoice's own mail thread and goes only on his Send.
source "$(dirname "$0")/lib.sh"
NUMBER="INV/26-27/001"
kv as owner web open home >/dev/null
kv as owner web wait "$NUMBER" >/dev/null || fail "the owner's Home doesn't show the late invoice"
for person in zoya dev; do
  kv as "$person" web open home >/dev/null
  expect_not_in "$(kv as "$person" web snapshot --full)" "$NUMBER" "$person's Home names the invoice"
done
kv as owner web open engine/invoices >/dev/null
# Its day was set when the instance began, which may be days ago by its clock.
row="$(kv as owner rpc avalon.engine.page '{"space":"invoices"}' |
  jq -ec --arg n "$NUMBER" '[.blocks[].rows[]? | select(.title == $n and .cells.due_on != null and .cells.client != null)][0]')" ||
  fail "Money doesn't say when $NUMBER is due and who owes it"
due="$(jq -r .cells.due_on <<<"$row")"
client="$(jq -r '.cells.client.to[0].title' <<<"$row")"
today="$(now_local)" || exit 1
days="$(node -e 'const at=(d)=>Date.parse(d.slice(0,10));process.stdout.write(String((at(process.argv[2])-at(process.argv[1]))/864e5))' "$due" "$today")"
late="$days $([[ "$days" == 1 ]] && echo day || echo days) late"
eventually on_page owner "$client $late" || fail "Money doesn't say $client's $NUMBER is $late"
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
