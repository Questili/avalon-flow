#!/usr/bin/env bash
# The owner has Finance make a report, then make it again with a change: each turn posts its own
# card with its own PDF, the first card and file stay as they were, and a made file's text can't be
# put back like a page's. Zoya can't open either.
source "$(dirname "$0")/lib.sh"
CHAT="$(rows "select owner_chat_id from avalon_leads where domain = 'finance'")"
[[ -n "$CHAT" ]] || fail "missing Finance chat"
TITLE="Studio review $RUN"
cards() {
  kv as owner rpc avalon.chat.history "{\"chatId\":\"$CHAT\",\"beforeSeq\":999999999,\"limit\":50}" |
    jq -c --arg run "$RUN" '[.widgets[] | select(.type == "doc" and (.state.title | contains($run))) |
      {id: .widgetId, message: .messageId, key: .state.key, version: .state.version, file: .state.file}] | sort_by(.key | ltrimstr("D-") | tonumber)'
}
make() {
  local out
  out="$(kv tool finance avalon_document "$(jq -nc --arg title "$TITLE" --arg body "$1" '{recipe:"report",title:$title,inputs:{title:$title,body:$body}}')" --say "$2")"
  expect_in "$out" "avalon_document: ok" "Finance couldn't make the report: $out"
}
make "Three clinics went live." "Make me a one-page report on the clinics"
first="$(keep first.json cards)"
jq -e 'length == 1 and (.[0].file | .mimeType == "application/pdf" and .bytes > 0 and (.sha256 | length) == 64)' <<<"$first" >/dev/null ||
  fail "the first turn didn't post one PDF card: $first"
make "Four clinics went live." "It was four clinics, change it"
both="$(keep second.json cards)"
jq -e --argjson first "$first" 'length == 2 and .[0] == $first[0] and .[1].message != .[0].message and .[1].file.sha256 != .[0].file.sha256' <<<"$both" >/dev/null ||
  fail "the second turn didn't post a card and a file of its own beside the first: $both"
for at in 0 1; do
  key="$(jq -r ".[$at].key" <<<"$both")"
  kv as owner rpc avalon.docs.get "{\"key\":\"$key\",\"version\":1}" |
    jq -e --argjson cards "$both" --argjson at "$at" '.bodyKind == "file" and .version.file == $cards[$at].file' >/dev/null ||
    fail "$key didn't open the file its card shows"
  expect_in "$(kv as zoya rpc avalon.docs.get "{\"key\":\"$key\"}" 2>&1 || true)" "not_found" "Zoya can open the owner's report"
done
refusal="$(kv as owner rpc avalon.docs.restore "{\"key\":\"$key\",\"version\":1,\"latest\":1}" 2>&1 || true)"
expect_in "$refusal" "generated file" "a made file's text was put back, or not refused in words: $refusal"
pass "two turns, two cards and two PDFs; the first stayed as it was; Zoya opens neither"
