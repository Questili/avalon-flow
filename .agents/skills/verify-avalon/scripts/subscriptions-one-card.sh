#!/usr/bin/env bash
# Zoya tells her agent once what she pays for each month. With no first day of the company it asks for
# one and adds nothing. Then her old mail is read, still adding nothing, and one card in her own chat
# has every subscription, its old payments, the month with no payment and the shops to follow. She
# unticks one and taps: exactly the rest is there, under its subscription and owed to her. A payment
# she had put in by hand isn't there twice, the next receipt adds itself, and Stop makes the one after
# it ask. Nobody else's reads show her mail.
source "$(dirname "$0")/lib.sh"
MAIL="$ROOT/.t3/avalon-verify/${AVALON_VERIFY_INSTANCE:-default}/userdata/avalon-fake-mail.json"
fake() { node "$ROOT/apps/server/scripts/avalon-fake-mail.ts" "$MAIL" "$@"; }
ME="zoya-$RUN@pixelhouse.example"
# A shop is compared without words that have a figure in them, a payment by its day and amount too.
WORD="$(tr 0-9 q-z <<<"$RUN")"
SHOP="Px$WORD"
OTHER="Cl$WORD"
CENTS=$((1000 + RANDOM % 8000))
PRICE="$((CENTS / 100)).$(printf %02d $((CENTS % 100)))"
FROM="receipts-$RUN@pixelry.example"
ELSE="billing-$RUN@cloudloft.example"
month() { node -e 'const d=new Date(process.argv[1]+"T00:00:00Z");d.setUTCMonth(d.getUTCMonth()+Number(process.argv[2]),5);process.stdout.write(d.toISOString().slice(0,10))' -- "$(day 0)" "$1"; }
said() { node -e 'process.stdout.write(new Date(process.argv[1]).toLocaleDateString("en-GB",{day:"numeric",month:"long",year:"numeric",timeZone:"UTC"}))' -- "$1"; }
receipt() { # who shop amount day [when it came]
  local domain="${1#*@}"
  fake deliver --to "$ME" --from "$2 <$1>" --subject "Your $2 receipt, $(said "$4")" --at "${5:-$4T06:00:00Z}" \
    --auth "mx.google.com; dkim=pass header.i=@$domain; spf=pass smtp.mailfrom=$domain; dmarc=pass header.from=$domain" \
    --body "$(printf 'Vendor: %s\nAmount: %s\nBought on: %s\nWhether the shop was paid, gave money back, or is still to be paid: Paid\n' "$2" "$3" "$(said "$4")")" >/dev/null
}
fake add-account google "$ME" "Zoya's own" >/dev/null
start="$(kv as zoya rpc avalon.connections.mineSignInStart '{"service":"google","returnTo":"web","another":true}')"
back="$(fake approve "$(jq -r .authorizationUrl <<<"$start")" "$ME")"
kv as zoya rpc avalon.connections.mineSignInFinish "$(jq -nc --arg response "$back" '{$response}')" >/dev/null ||
  fail "Zoya couldn't connect her own mailbox"

for n in -5 -4 -2 -1; do receipt "$FROM" "$SHOP" "\$$PRICE" "$(month $n)"; done
for n in -2 -1; do receipt "$ELSE" "$OTHER" "INR 1200.00" "$(month $n)"; done
trap 'role zoya spending team false' EXIT
role zoya spending team true
hand="$(added zoya expenses "$(jq -nc --arg what "$SHOP" --arg day "$(month -4)" --arg me "$(id_of zoya)" --argjson cents "$CENTS" \
  '{currency:"USD",what:$what,vendor:$what,amount:$cents,bought:$day,funded_by:$me,payback:"owed"}')")"
expenses() { found_by zoya "$SHOP" | jq '[.hits[] | select(.kind == "expenses")] | length'; }
[[ "$(expenses)" == 1 ]] || fail "her own hand-written payment isn't the only one before: $(expenses)"

ask="$(jq -nc --arg shop "$SHOP" --arg other "$OTHER" --arg from "$FROM" --arg else "$ELSE" --arg price "$PRICE" '{space:"spending",change:"take_subscriptions",subscriptions:[
  {what:$shop,shop:$shop,amount:$price,currency:"USD",every:"monthly",from:[$from]},
  {what:$other,shop:$other,amount:"1200",currency:"INR",every:"monthly",from:[$else]}]}')"
if [[ "$(rows "select count(*) from avalon_company_profile where json_extract(profile_json, '$.startedOn') is not null" 2>/dev/null || echo 0)" != 1 ]]; then
  expect_in "$(kv tool chief space_manage_ask "$ask" --as-turn-of zoya --raw 2>&1 || true)" "which day the company began" "without a first day it didn't ask for one"
fi
ask="$(jq -c --arg since "$(month -6)" '. + {since:$since}' <<<"$ask")"
group="$(jq -nc --arg chief "$(id_of chief)" --arg zoya "$(id_of zoya)" --arg title "Desk $RUN" \
  '{title:$title,agentIds:[$chief],personIds:[$zoya],leadAgentId:$chief}')"
group="$(kv as owner rpc avalon.groups.create "$group" | jq -er .chatId)" || fail "couldn't make a group"
elsewhere="$(kv tool chief space_manage_ask "$ask" --as-turn-of zoya --chat "$group" --raw 2>&1 || true)"
expect_in "$elsewhere" "own chat" "in a group it read her mailbox"
shown() { kv tool chief space_manage_ask "$ask" --as-turn-of zoya --raw 2>&1 || true; }
for _ in 1 2 3 4 5 6; do
  answer="$(shown)"
  contains "$answer" '"asked":true' && break
  contains "$answer" '\"asked\":true' && break
  [[ "$(expenses)" == 1 ]] || fail "something was added before her tap"
done
expect_in "$answer" "1 payment already there goes under it" "her hand-written payment isn't seen: $answer"
expect_in "$answer" "No payment was found in your mail for" "the card doesn't say what is missing: $answer"
[[ "$(expenses)" == 1 ]] || fail "something was added before her tap"
card="$(card_id "Add 2 subscriptions")"
[[ -n "$card" ]] || fail "no card was posted: $answer"
act_card() { kv as "$1" rpc avalon.widgets.act "$(jq -nc --arg w "$card" --argjson r "$(card_revision "$card")" --arg id "$SCRIPT-$RUN-$1" --argjson off "$2" '{widgetId:$w,revision:$r,actionId:"choose",value:"option-1",clientActionId:$id,off:$off}')" 2>&1 || true; }
expect_not_in "$(act_card owner '["2"]')" '"messageId"' "the owner could tap Zoya's card"
[[ "$(expenses)" == 1 ]] || fail "somebody else's tap added something"
kv as zoya web open chat:chief >/dev/null
kv as zoya web click --role checkbox --name "$OTHER" >/dev/null || fail "no tick for $OTHER"
kv as zoya web click --name "Add them" >/dev/null || fail "no button on the card"
eventually --for 40 expect_row "select 1 from avalon_widgets where widget_id = '$card' and state_json like '%1 subscription added%'" "her tap didn't add it"
[[ "$(expenses)" == 4 ]] || fail "not exactly three old payments beside the one by hand: $(expenses)"
subs="$(found_by zoya "$SHOP" | jq '[.hits[] | select(.kind == "subscriptions")] | length')"
[[ "$subs" == 1 ]] || fail "$subs subscriptions instead of the one she left ticked"
kv clock advance 1d >/dev/null
now="$(kv clock show | sed -nE 's/.* ([0-9T:-]+)Z UTC.*/\1:00Z/p')"
receipt "$FROM" "$SHOP" "\$$PRICE" "$(day 0)" "$now"
kv clock advance 1h >/dev/null
five() { [[ "$(expenses)" == 5 ]]; }
eventually --for 200 five || fail "the next receipt didn't add itself: $(expenses)"
mine() { kv as "$1" rpc avalon.engine.feeds '{"space":"spending","own":true}' 2>&1 || true; }
shop="$(mine zoya | jq -r --arg name "$SHOP" '.follows[] | select(.name == $name) | .shop')"
[[ -n "$shop" ]] || fail "what she said yes to isn't listed: $(mine zoya)"
for who in owner dev; do expect_not_in "$(mine $who)" "$WORD" "$who sees Zoya's senders or shops"; done
kv as zoya rpc avalon.engine.ownFollowStop "$(jq -nc --arg shop "$shop" '{$shop}')" >/dev/null
expect_not_in "$(mine zoya | jq -c .follows)x" "$WORD" "Stop left it there"
pass "one card and one tap: $hand counted once, three old payments added, the unticked one left out, the next receipt by itself, and Stop"
