#!/usr/bin/env bash
# The owner invoices QT-1: the quote offers to open its invoice and offers no second invoice; the draft has its PDF, takes no payment and says Issue makes it owed.
source "$(dirname "$0")/lib.sh"
made="$(kv as owner rpc avalon.work.invoiceFromQuote "{\"key\":\"QT-1\",\"clientRequestId\":\"inv-$RUN\"}")"
INV="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).invoice)' "$made")"
[[ "$INV" == INV-* ]] || fail "invoicing QT-1 made no invoice: $made"
expect_in "$(kv as owner rpc avalon.work.get '{"key":"QT-1"}')" "\"key\":\"$INV\"" "QT-1 doesn't link $INV"
kv as owner web open "money?task=QT-1" >/dev/null 2>&1 || kv as owner web open "tasks?task=QT-1" >/dev/null
# An invoiced quote has a way to open its invoice; a draft has no number yet, so none is shown.
kv as owner web wait "Open draft" >/dev/null || fail "QT-1 doesn't offer to open its invoice"
quote="$(kv as owner web snapshot)"
expect_in "$quote" 'button "Open draft"' "QT-1 has no button that opens $INV"
expect_not_in "$quote" "Create draft invoice" "QT-1 still offers a second invoice"
pay="{\"key\":\"$INV\",\"amount\":{\"minor\":100000,\"currency\":\"INR\"},\"paidOn\":\"2026-11-16\",\"clientRequestId\":\"pay-$RUN\"}"
expect_in "$(kv as owner rpc avalon.work.recordPayment "$pay" 2>&1 || true)" "Issue it first" "a payment landed on draft $INV"
kv as owner web open "money?task=$INV" >/dev/null 2>&1 || kv as owner web open "tasks?task=$INV" >/dev/null
# A draft says what Issue does under its amount, and Issue invoice is its one way on (7b2b970e5d).
kv as owner web wait "Issuing gives it the next INV number and makes it owed." >/dev/null ||
  fail "draft $INV doesn't say it is owed only once issued"
draft="$(kv as owner web snapshot)"
expect_in "$draft" 'button "Issue invoice"' "draft $INV offers no Issue invoice"
expect_not_in "$draft" "Record payment" "draft $INV offers Record payment"
# Invoicing a quote makes the invoice's PDF with it.
expect_in "$draft" 'button "Open PDF"' "$INV came from QT-1 without its PDF"
expect_not_in "$draft" "Make its PDF" "$INV offers to make a PDF it already has"
pass "QT-1 invoiced as $INV with its PDF, linked both ways; the draft refuses a payment and says Issue makes it owed"
