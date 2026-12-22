#!/usr/bin/env bash
# Rhea points at the same task in her own chat and a room Zoya reads.
# shellcheck source=/dev/null
source "$(dirname "$0")/lib.sh"

people="$(kv people)"
chief="$(awk -F '\t' '$1 == "chief" {print $3}' <<<"$people")"
zoya="$(awk -F '\t' '$1 == "zoya" {print $3}' <<<"$people")"
direct="$(rows "select owner_chat_id from avalon_leads where domain = 'finance'")"
[[ -n "$chief" && -n "$zoya" && -n "$direct" ]] || fail "missing lifecycle seed"
group="$(kv as owner rpc avalon.groups.create "{\"title\":\"Context $RUN\",\"agentIds\":[\"$chief\"],\"personIds\":[\"$zoya\"],\"leadAgentId\":\"$chief\"}" | jq -er .chatId)"
history() {
  kv as "$1" rpc avalon.chat.history "{\"chatId\":\"$2\",\"beforeSeq\":999999999,\"limit\":50}"
}

# Role-card parity through a real transition: Undo must disappear for both
# readers, but only the setter/owner can start the stopped reminder again.
item="viewport-$RUN"
due="$(node -e 'console.log(new Date(Number(process.argv[1])+3600000).toISOString().replace("Z","+00:00"))' "$(now_ms)")"
out="$(kv tool chief avalon_defer "{\"itemId\":\"$item\",\"chatId\":\"$group\",\"what\":\"Review context $RUN\",\"due\":\"$due\",\"onDue\":\"remind\"}" \
  --chat "$group" --as-turn-of owner --say "Remind this chat to review context $RUN in one hour" --reply "Set.")"
expect_in "$out" "avalon_defer: ok" "shared reminder failed: $out"

card() {
  history owner "$group" | jq -ce --arg id "$item" '
    [.widgets[] | select(.type == "deferral" and .state.itemId == $id)] | select(length == 1) | .[0]'
}
tap() {
  local input
  input="$(jq -c --arg action "$2" --arg request "$1-$2-$RUN" '
    {widgetId, revision, actionId:$action, value:.state.itemId, clientActionId:($request + "-" + (.revision | tostring))}' <<<"$3")"
  kv as "$1" rpc avalon.widgets.act "$input"
}
check_card() {
  local phase="$1" action="$2" label="$3" widget who screen refusal
  widget="$(keep "$phase.json" card)"
  if [[ "$phase" == settled ]]; then
    jq -e '.closedAt != null and .state.closed == "undone" and .state.actions == ["start_again"]' <<<"$widget" >/dev/null ||
      fail "Undo did not leave a restartable receipt"
  fi
  for who in owner zoya; do
    kv as "$who" web open "$group" >/dev/null
    kv as "$who" web wait "Review context $RUN" >/dev/null
    if [[ "$phase" == settled ]]; then kv as "$who" web wait "Undone" >/dev/null; fi
    screen="$(keep "$who-$phase.txt" kv as "$who" web snapshot --full)"
    if [[ "$phase" == settled ]]; then
      expect_in "$screen" "Undone" "$who lost the receipt outcome"
      expect_not_in "$screen" 'button "Undo this"' "$who still sees a dead Undo"
    fi
    if [[ "$who" == owner ]]; then
      expect_in "$screen" "button \"$label\"" "owner missing $action"
    else
      expect_not_in "$screen" "button \"$label\"" "Zoya offered $action"
    fi
  done
  if refusal="$(tap zoya "$action" "$widget" 2>&1)"; then fail "Zoya could $action"; fi
  expect_in "$refusal" "not_allowed" "unexpected Zoya $action refusal: $refusal"
  tap owner "$action" "$widget" >/dev/null
}
check_card open undo "Undo this"
check_card settled start_again "Start this follow-up again"
reopened="$(keep reopened.json card)"
jq -e '.closedAt == null and .state.actions == ["undo"]' <<<"$reopened" >/dev/null ||
  fail "Start again did not reopen the reminder"
# Leave no live reminder to fire in a later scenario.
tap owner undo "$reopened" >/dev/null

# Keep the task with Rhea. Zoya reads it via P-1, not as its holder.
title="Quiet ledger $RUN"
created="$(kv as owner rpc avalon.work.create "{\"title\":\"$title\",\"project\":\"P-1\",\"clientRequestId\":\"viewport-$RUN\"}")"
key="$(jq -er '.key | select(test("^W-[0-9]+$"))' <<<"$created")"
rev="$(jq -er .rev <<<"$created")"
send() {
  local input
  input="$(jq -nc --arg chat "$1" --arg id "$2-$RUN" --arg key "$3" '
    {chatId:$chat, clientMessageId:$id, body:("Check the selection " + $id),
     refs:[{_tag:"record",key:$key},{_tag:"space",space:"tasks"}]}')"
  kv as owner rpc avalon.messages.send "$input"
}
refuse() {
  local refusal
  if refusal="$(send "$group" "$1" "$2" 2>&1)"; then fail "shared chat accepted $2"; fi
  [[ "$refusal" == *not_found* || "$refusal" == *not_allowed* ]] || fail "unexpected refusal: $refusal"
  expect_no_row "select 1 from avalon_messages where chat_id = '$group' and client_message_id = 'send:$1-$RUN'" "refused message was persisted"
}
read_refs() {
  local page
  page="$(keep "$1-$4.json" history "$1" "$2")"
  # clientMessageId is private to the sender. Compare the same server message across readers.
  jq -ce --arg id "$3" '
    [.messages[] | select(.messageId == $id)] | select(length == 1) | .[0].refs
    | select(length == 2 and .[0]._tag == "record" and .[1]._tag == "space"
        and .[1].space == "tasks" and (.[1].title | length) > 0)' <<<"$page" ||
    fail "$1 missing a unique $3 message with both refs ($4)"
}

# Prove the invoice exists and resolves privately before checking its refusal.
money="$(rows "select sees_money from avalon_people where person_id = '$zoya'")"
[[ "$money" == 0 || "$money" == 1 ]] || fail "unknown Money access for Zoya"
place() { kv as owner rpc avalon.people.setPlaces "{\"personId\":\"$zoya\",\"money\":$1}" >/dev/null; }
if [[ "$money" == 1 ]]; then
  trap 'place true' EXIT
  place false
fi
invoice="$(send "$direct" invoice INV-1 | jq -er .messageId)"
read_refs owner "$direct" "$invoice" invoice | jq -e '.[0] | .key == "INV-1" and (.title | length) > 0' >/dev/null ||
  fail "owner did not get the invoice label"
refuse restricted INV-1

shared="$(send "$group" shared "$key" | jq -er .messageId)"
read_refs zoya "$group" "$shared" before | jq -e --arg k "$key" --arg t "$title" '.[0] | .key == $k and .title == $t' >/dev/null ||
  fail "Zoya did not get the readable task"
kv as owner rpc avalon.work.update "{\"key\":\"$key\",\"rev\":$rev,\"sensitive\":true}" | jq -e .sensitive >/dev/null ||
  fail "could not mark $key sensitive"
refuse sensitive "$key"
private="$(send "$direct" private "$key" | jq -er .messageId)"
read_refs owner "$direct" "$private" private | jq -e --arg k "$key" --arg t "$title" '.[0] | .key == $k and .title == $t' >/dev/null ||
  fail "private owner chat lost its label"
masked="$(read_refs zoya "$group" "$shared" after)"
expect_not_in "$masked" "$title" "Zoya still sees a private title"
jq -e --arg k "$key" '.[0] | .key == $k and (.title | test("private|hidden|unavailable";"i")) and (has("number") | not)' <<<"$masked" >/dev/null ||
  fail "the old task chip did not become a masked placeholder"
pass "owner and Zoya: record and Space refs, shared refusals, read-time masking and role-correct Undo/Start again"
