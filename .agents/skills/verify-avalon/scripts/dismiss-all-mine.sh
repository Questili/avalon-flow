#!/usr/bin/env bash
# Dismiss all clears every question addressed to the caller, live on their open page, tells the
# asking agent, and leaves another person's question open. A second call clears nothing.
source "$(dirname "$0")/lib.sh"
ask() { kv tool "$1" avalon_ask "{\"question\":\"$2\",\"answers\":[{\"label\":\"Yes\"},{\"label\":\"No\"}]}" "${@:3}" | sed -n 's/.*"askId":"\([^"]*\)".*/\1/p'; }
A="$(ask finance "Chase INV-1 today? $RUN-a")"
B="$(ask finance "Pause the P-2 renewal? $RUN-b")"
Z="$(ask chief "Can you send the logo files? $RUN-z" --as-turn-of zoya)"
[[ -n "$A" && -n "$B" && -n "$Z" ]] || fail "an agent couldn't ask ($A/$B/$Z)"
kv as owner web open chat:finance >/dev/null
kv as owner web wait "$RUN-b" >/dev/null || fail "the owner's chat doesn't show the questions"
dismissed_lines() { rg -cF "You dismissed this." <<<"$1" || true; }
before="$(dismissed_lines "$(kv as owner web snapshot)")"
out="$(keep dismiss-all.json kv as owner rpc avalon.asks.dismissAll '{}')"
expect_in "$out" '"dismissed":' "dismiss all gave no count: $out"
# Dismissed, not answered: Finance isn't woken for it (e334c54c63), it reads them on its next turn.
for id in "$A" "$B"; do
  expect_no_row "select 1 from avalon_asks where ask_id = '$id' and ending is null" "$id is still open after dismiss all"
  expect_row "select 1 from avalon_asks where ask_id = '$id' and json_extract(answer_json, '\$.dismissed') = 1" "$id didn't close as dismissed"
  expect_no_row "select 1 from avalon_events where dedupe_key like 'ask:$id:%'" "dismissing $id woke Finance"
done
expect_row "select 1 from avalon_asks where ask_id = '$Z' and ending is null" "the owner's dismiss all closed Zoya's question"
# The owner's page stays open: both cards must turn to the dismissed line there without a reload.
# That line no longer repeats the question.
both_dismissed() {
  local page
  page="$(keep page.txt kv as owner web snapshot)"
  [[ "$(dismissed_lines "$page")" -ge $((${before:-0} + 2)) ]] && ! contains "$page" "$RUN-"
}
eventually both_dismissed || fail "the owner's open page didn't show both questions dismissed"
kv tool finance pulse_read '{}' --say "Anything new? ($RUN)" >/dev/null
told="$(kv prompt wait "dismissed without a choice" --timeout 60)"
prompt="$(node -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")).prompt)' "$ROOT/$(sed -n 's/^(prompt \(.*\))$/\1/p' <<<"$told")")"
expect_in "$prompt" "$RUN-a" "Finance's next turn wasn't told the INV-1 question was dismissed"
expect_in "$prompt" "$RUN-b" "Finance's next turn wasn't told the P-2 question was dismissed"
expect_not_in "$prompt" "$RUN-z" "Finance's next turn was told about Zoya's question"
again="$(kv as owner rpc avalon.asks.dismissAll '{}')"
expect_in "$again" '"dismissed":0' "a second dismiss all cleared more: $again"
pass "two questions dismissed live, Finance not woken and told on its next turn, Zoya's left open, the second call cleared none"
