#!/usr/bin/env bash
# The owner sets a goal, reads the coming-up dates, and sets an advance against INV-1 on Money; members can do none of it.
source "$(dirname "$0")/lib.sh"
# Days after the instance's now (its clock may be ahead of the host's).
NOW_MS="$(now_ms)"
day() { node -e 'process.stdout.write(new Date(+process.argv[2]+Number(process.argv[1])*864e5).toISOString().slice(0,10))' -- "$1" "$NOW_MS"; }
GOAL="Ship two pilots $RUN"
kv as owner rpc avalon.goals.save "{\"title\":\"$GOAL\",\"measure\":\"manual\",\"target\":\"2\",\"current\":0,\"startsOn\":\"$(day 0)\",\"dueOn\":\"$(day 45)\",\"clientRequestId\":\"goal-$RUN\"}" >/dev/null
expect_in "$(kv as owner rpc avalon.goals.list)" "$GOAL" "the owner's goals don't list the new goal"
for person in zoya dev; do
  body="{\"title\":\"Not mine $RUN\",\"measure\":\"manual\",\"target\":\"1\",\"startsOn\":\"$(day 0)\",\"dueOn\":\"$(day 9)\",\"clientRequestId\":\"goal-$person-$RUN\"}"
  refused="$(kv as "$person" rpc avalon.goals.save "$body" 2>&1 || true)"
  expect_in "$refused" "Only an owner" "$person could set a goal"
done
# The project's renewal is a reminder on Overview; Money's agenda lists invoice dates.
kv as owner web open money >/dev/null
kv as owner web wait "Renewal due" >/dev/null || fail "the owner's overview doesn't show a renewal"
expect_in "$(kv as owner web snapshot)" "Orbit Dental care retainer Renewal due" "the owner's renewal isn't for P-2"
kv as owner web click --name "Reports" >/dev/null
kv as owner web click --name "All dates" >/dev/null
kv as owner web wait "Invoices · Due" >/dev/null || fail "the owner can't reach the due date"
dates="$(kv as owner web snapshot)"
expect_in "$dates" "Retainer, Orbit Dental Care Invoices · Due" "the owner's dates don't show Orbit Dental's due invoice"
window="{\"from\":\"$(day -30)\",\"to\":\"$(day 30)\"}"
kv as owner rpc avalon.work.dates "$window" | node -e '
  const { rows } = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
  if (!rows.some(r => r.record.key === "INV-1" && r.kind === "due" && r.record.title === "Retainer, Orbit Dental Care")) process.exit(1);
' || fail "the invoice date isn't INV-1"
expect_in "$(kv as zoya rpc avalon.work.dates "$window" 2>&1 || true)" "not_allowed" "Zoya can read the dates"
# Receipt: an advance from Orbit Dental, set against INV-1 in the Set against dialog, once.
body="{\"advance\":{\"client\":\"C-2\",\"amount\":{\"minor\":100000,\"currency\":\"INR\"},\"receivedOn\":\"$(day 0)\"},\"towards\":\"Advance $RUN\",\"clientRequestId\":\"rct-$RUN\"}"
made="$(kv as owner rpc avalon.work.makeReceipt "$body")"
receipt="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).receipt.key)' "$made")"
kv as owner web open money >/dev/null
kv as owner web click --name "Reports" >/dev/null
kv as owner web wait "to set against an invoice" >/dev/null || fail "the new advance isn't in Reports"
kv as owner web click --name "Receipts" >/dev/null
expect_in "$(kv as owner web snapshot)" "Advance $RUN Not set against an invoice yet" "the new advance isn't on Money"
kv as owner web click --name "Set against invoice" >/dev/null
kv as owner web click --name "Set against invoice" >/dev/null
kv as owner web wait "Receipt " >/dev/null || fail "setting $receipt against INV-1 said nothing"
expect_in "$(kv as owner rpc avalon.work.receipts '{}')" "\"key\":\"$receipt\"" "avalon.work.receipts lost $receipt"
applied="$(kv as owner rpc avalon.work.receipts '{}' | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);process.stdout.write(String((r.receipts??r.rows??[]).find(x=>x.key===process.argv[1])?.invoice))})' "$receipt")"
[[ "$applied" == "INV-1" ]] || fail "$receipt is set against '$applied', not INV-1"
body="{\"key\":\"$receipt\",\"against\":\"INV-1\",\"clientRequestId\":\"rct-again-$RUN\"}"
again="$(kv as owner rpc avalon.work.makeReceipt "$body" 2>&1 || true)"
expect_in "$again" "\"invoice\":\"INV-1\"" "setting it again didn't answer with the same receipt"
body="{\"key\":\"$receipt\",\"against\":\"INV-1\",\"clientRequestId\":\"rct-z-$RUN\"}"
expect_in "$(kv as zoya rpc avalon.work.makeReceipt "$body" 2>&1 || true)" "Only an owner" "Zoya could set a receipt"
pass "goal $GOAL saved, dates show INV-1 and Overview shows P-2, $receipt set against INV-1 once; Zoya and Dev refused"
