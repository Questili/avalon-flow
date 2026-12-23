#!/usr/bin/env bash
# Zoya asks Chief of staff, in her own chat, for two tasks of her own: they are saved at once, hers
# and asked by her, and her open Tasks page lists them. She finishes one on the page. Arjun, on the
# same team, sees neither.
source "$(dirname "$0")/lib.sh"
ONE="Proof $RUN: send the Calder proposal"
TWO="Proof $RUN: update the price sheet"
DUE="$(day 3)"
kv as zoya web open engine/tasks >/dev/null
kv as zoya web wait "Design the booking flow screens" >/dev/null || fail "Zoya's Tasks never loaded"
said="$(keep member-own-task.txt agent_does chief "[{\"do\":\"add\",\"kind\":\"tasks\",\"with\":{\"what\":\"$ONE\",\"owner\":\"me\",\"due\":\"$DUE\"}},{\"do\":\"add\",\"kind\":\"tasks\",\"with\":{\"what\":\"$TWO\"}}]" \
  --as-turn-of zoya --say "Make me two tasks: send the Calder proposal by Friday, and update the price sheet")"
ids="$(jq -r '.response.result.structuredContent.saved[]?.id' <<<"$said")"
[[ "$(grep -c '^tasks:' <<<"$ids" || true)" == 2 ]] || fail "Zoya's own turn couldn't make her two tasks: $said"
first="$(head -1 <<<"$ids")"
for id in $ids; do
  jq -e --arg id "$id" '.response.result.structuredContent.saved[] | select(.id == $id) | .fields | .owner == "Zoya Sheikh" and .asked_by == "Zoya Sheikh"' >/dev/null <<<"$said" ||
    fail "$id isn't Zoya's, asked by Zoya: $said"
done
# Her page was open all along: both arrive without a reload.
kv as zoya web wait "$ONE" >/dev/null || fail "Zoya's open Tasks never showed her new task"
kv as zoya web wait "$TWO" >/dev/null || fail "Zoya's open Tasks never showed her second task"
kv as zoya web click --name "Mark done: $ONE" >/dev/null || fail "Zoya can't tick her own task"
finished() { record zoya tasks "$first" | jq -e '.about.row.stage == "done"'; }
eventually finished || fail "ticked, $first isn't done"
kv as zoya web wait "$ONE" --gone >/dev/null || fail "her finished task stayed in her list"
kv as arjun web open engine/tasks >/dev/null
kv as arjun web wait "SMS reminder integration" >/dev/null || fail "Arjun's Tasks never loaded"
for id in $ids; do cant_open arjun tasks "$id"; done
expect_not_in "$(found_by arjun "$RUN")" "$RUN" "Arjun's search finds Zoya's own tasks"
pass "Zoya made her own two tasks in her chat, saw them arrive and ticked one; Arjun sees neither"
