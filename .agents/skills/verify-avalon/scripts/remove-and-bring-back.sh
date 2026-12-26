#!/usr/bin/env bash
# Removing Arjun changes his access only: his task stays his and no agent starts on it.
# His browser then says his access ended instead of asking to pair, and Zoya's chat with him leaves
# her list; opened, it keeps its history with "That person is no longer on the team." where she'd
# type, the host refuses her a new message there, and her Message someone doesn't offer him.
# A new link from Meera brings him back as the same person: his level, his roles in the Spaces he
# worked in, his chat with its history and his task. Zoya's chat with him takes her words again.
# What an agent asked him closes with him, its card saying so, and that agent is told once that
# its ask ended, while his task stays his and starts no one. Adding
# "Arjun Rao" again offers to bring him back instead of making a second person, and yes is the link.
# Meera removes him and makes the new link on the web, from Settings → Team → Arjun, so a
# teammate page that opens out of reach (behind the Settings modal) fails here.
source "$(dirname "$0")/lib.sh"
q() { kv db "$1" | tail -n +2 | tail -1; }
ARJUN="$(q "select person_id from avalon_people where display_name = 'Arjun Rao'")"
SESSION="$ROOT/.t3/avalon-verify/${AVALON_VERIFY_INSTANCE:-default}/verify/sessions/arjun.json"
is_in() { [[ "$(q "select coalesce(removed_at, 'in') from avalon_people where person_id = '$ARJUN'")" == in ]]; }
# A run that stops while he is removed brings him back the same way, so later scripts still have him.
bring_back_on_exit() {
  is_in && return 0
  local secret
  secret="$(kv as owner rpc avalon.people.createInvite "{\"displayName\":\"Arjun Rao\",\"personId\":\"$ARJUN\"}" |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).secret??""))')" || true
  [[ -n "$secret" ]] || { echo "FAIL $SCRIPT: no link to bring Arjun back; later scripts will miss him" >&2; return 0; }
  kv as arjun web open "/avalon/invite#$secret" >/dev/null 2>&1 || true
  kv as arjun web click --name "Join" >/dev/null 2>&1 || true
  for _ in $(seq 1 60); do is_in && break; sleep 1; done
  rm -f "$SESSION"
  role arjun tasks team true
  role arjun projects team true
  is_in || echo "FAIL $SCRIPT: Arjun's browser didn't take the link back; later scripts will miss him" >&2
}
trap bring_back_on_exit EXIT
TITLE="Proof b$RUN: label the clinic photo folders"
SAID="Proof s$RUN: I'll start on the photo folders tomorrow."
# His browser signs in now, while he is in; after removal it may not sign him back in.
kv as arjun web open chat:chief >/dev/null
task="$(added owner tasks "{\"what\":\"$TITLE\",\"owner\":\"$ARJUN\"}")"
held_by() { record owner tasks "$task" | jq -r '[.blocks[] | select(._tag == "record")][0].row.cells.owner.who[0].name'; }
[[ "$(held_by)" == "Arjun Rao" ]] || fail "couldn't give Arjun a task"
kv tool chief pulse_read '{}' --as-turn-of arjun --say "$SAID" >/dev/null
ASK="Proof q$RUN: shall I file the clinic photos under 2026?"
asked="$(kv tool chief avalon_ask "{\"question\":\"$ASK\",\"answers\":[{\"label\":\"File them\"},{\"label\":\"Leave them\"}]}" \
  --as-turn-of arjun --say "Proof a$RUN: where do the photos go?")"
expect_in "$asked" "avalon_ask: ok" "Chief of staff couldn't ask Arjun: $asked"
[[ "$(q "select coalesce(ending, 'open') from avalon_asks where question = '$ASK'")" == open ]] ||
  fail "Chief of staff's question to Arjun isn't open"
access="$(q "select access from avalon_people where person_id = '$ARJUN'")"
roles_of() { rows "select space, role from avalon_engine_roles where person = '$ARJUN' order by space, role"; }
roles="$(roles_of)"
[[ -n "$roles" ]] || fail "Arjun has no role to lose"
pair="$(kv as zoya rpc avalon.chats.withPerson "{\"personId\":\"$ARJUN\"}" |
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.parse(s).chatId))')"
kv as zoya rpc avalon.messages.send "{\"chatId\":\"$pair\",\"clientMessageId\":\"gone-$RUN\",\"body\":\"Proof g$RUN: see you Monday\"}" >/dev/null
zoya_list() { kv as zoya web open home >/dev/null && kv as zoya web snapshot --full; }
# His chat's own row, not another chat's preview that names him.
ROW='link "Arjun Rao,'
expect_in "$(zoya_list)" "$ROW" "Zoya's chat with Arjun isn't on her list"

# A group he already left must stay closed; only memberships closed by removal come back.
left_chats() { kv db "select chat_id, left_at from avalon_chat_members where person_id = '$ARJUN' and left_at is not null order by chat_id"; }
already_left="$(left_chats)"
events="$(q "select coalesce(max(rowid), 0) from avalon_events")"
kv as meera web open "/avalon?settings=team" >/dev/null
kv as meera web click --name "Arjun Rao" >/dev/null || fail "Settings → Team has no Arjun Rao to open"
kv as meera web click --name "Sign-in and devices" >/dev/null || fail "Arjun's page has no Sign-in and devices"
# Its Remove access row ends in a Remove button; its confirm is Remove access.
kv as meera web click --name "Remove" >/dev/null ||
  fail "Remove access on Arjun's page can't be clicked on the web"
kv as meera web wait "Remove Arjun" >/dev/null || fail "Remove access asked nothing"
kv as meera web click --name "Remove access" >/dev/null || fail "the confirm's Remove access can't be clicked"
for _ in $(seq 1 20); do
  [[ "$(q "select coalesce(removed_at, 'in') from avalon_people where person_id = '$ARJUN'")" != in ]] && break
  sleep 1
done
[[ "$(q "select coalesce(removed_at, 'in') from avalon_people where person_id = '$ARJUN'")" != in ]] ||
  fail "Remove access on the web didn't remove Arjun"
[[ "$(held_by)" == "Arjun Rao" && "$(record owner tasks "$task" | jq -r .about.row.stage)" == open ]] ||
  fail "$task left Arjun when his access was removed"
# Nobody picks up what he held by itself: one card asks the owners who takes it.
HELD_BY="$(q "select state_json from avalon_widgets where closed_at is null and state_json like '%Arjun Rao left the team and looked after%' order by rowid desc limit 1")"
expect_in "$HELD_BY" "Who takes them?" "no card asks the owners who takes what Arjun looked after"
expect_in "$HELD_BY" "Leave them as they are" "the card can't leave them in his name"
[[ "$(q "select ending from avalon_asks where question = '$ASK'")" == moot ]] ||
  fail "the question to Arjun stayed open after he was removed"
expect_in "$(q "select w.state_json from avalon_widgets w join avalon_asks k on k.widget_id = w.widget_id where k.question = '$ASK'")" \
  "The person no longer has access." "the question's card doesn't say it closed"
[[ "$(q "select count(*) from avalon_waiting where person_id = '$ARJUN' and resolved_at is null")" == 0 ]] ||
  fail "something still waits on Arjun after he was removed"
sleep 5
# The asking agent hears its ask ended (an ended ask tells its asker); nothing starts on him or
# his task. Other agents' own timed work (an overdue invoice's pulse) may still run meanwhile.
AID="$(q "select ask_id from avalon_asks where question = '$ASK'")"
[[ "$(q "select count(*) from avalon_events where dedupe_key = 'ask:$AID:moot'")" == 1 ]] ||
  fail "Chief of staff wasn't told once that its ask to Arjun ended"
[[ "$(q "select count(*) from avalon_events where rowid > $events and dedupe_key <> 'ask:$AID:moot' and (json like '%$task%' or json like '%$ARJUN%')")" == 0 ]] ||
  fail "an agent started work on $task or for Arjun when he was removed"

[[ -z "$(roles_of)" ]] || fail "Arjun kept roles in Spaces after his access ended: $(roles_of)"
expect_not_in "$(zoya_list)" "$ROW" "Zoya's chat with Arjun stayed listed after his access ended"
GONE="That person is no longer on the team."
kv as zoya web open "$pair" >/dev/null
kv as zoya web wait "Proof g$RUN: see you Monday" >/dev/null || fail "Zoya's chat with Arjun lost its history"
opened="$(kv as zoya web snapshot)"
expect_in "$opened" "$GONE" "Zoya's chat with Arjun doesn't say he's no longer on the team"
expect_not_in "$opened" 'textbox "Message Arjun Rao"' "Zoya can still type to Arjun after his access ended"
dead="$(kv as zoya rpc avalon.messages.send "{\"chatId\":\"$pair\",\"clientMessageId\":\"dead-$RUN\",\"body\":\"Proof d$RUN\"}" 2>&1 || true)"
expect_in "$dead" \
  "not_found" "the host took Zoya's message to Arjun after his access ended"
kv as zoya web click --name "New" >/dev/null
kv as zoya web click --name "Message someone" >/dev/null
kv as zoya web wait "Only you and they can read it." >/dev/null || fail "Zoya's Message someone didn't open"
expect_not_in "$(kv as zoya web snapshot)" 'button "Message Arjun Rao"' "Zoya's Message someone offers Arjun after his access ended"

kv as arjun web open /avalon >/dev/null || true
# "Your access to Avalon Flow has ended" on the pairing page; the in-app gate names the company.
kv as arjun web wait "Your access to" >/dev/null || fail "Arjun's browser doesn't say his access ended"
expect_in "$(kv as arjun web snapshot)" "has ended" "Arjun's browser doesn't say his access ended"

kv as meera web wait "Make a new link" >/dev/null || fail "Arjun's page offers no new link once removed"
# Adding him by name again is the same way back, never a second Arjun.
people="$(q "select count(*) from avalon_people")"
kv as meera web open "/avalon?settings=team" >/dev/null
kv as meera web click --name "Add teammate" >/dev/null || fail "Team has no Add teammate"
kv as meera web type --name "Their name" "Arjun Rao" >/dev/null
kv as meera web click --name "Make link" >/dev/null || fail "Make link can't be clicked"
kv as meera web wait "Bring back Arjun Rao (removed" >/dev/null ||
  fail "adding Arjun Rao again didn't offer to bring him back"
[[ "$(q "select count(*) from avalon_people")" == "$people" ]] || fail "adding Arjun Rao again made a second person"
kv as meera web click --name "Bring back Arjun Rao" >/dev/null || fail "Bring back can't be clicked"
kv as meera web wait "Copy link" >/dev/null || fail "Bring back showed no link"
secret="$(kv as meera web snapshot | grep -o 'invite#[A-Za-z0-9._~-]*' | head -1 | cut -d'#' -f2)"
[[ -n "$secret" ]] || fail "the new link isn't on Meera’s screen"
kv as arjun web open "/avalon/invite#$secret" >/dev/null
kv as arjun web click --name "Join" >/dev/null || fail "the new link's page has no Join"
for _ in $(seq 1 30); do
  [[ "$(q "select coalesce(removed_at, 'back') from avalon_people where person_id = '$ARJUN'")" == back ]] && break
  sleep 1
done
[[ "$(q "select access from avalon_people where person_id = '$ARJUN'")" == "$access" ]] ||
  fail "Arjun didn't come back as $access"
[[ "$(left_chats)" == "$already_left" ]] || fail "Arjun's return didn't restore exactly his previous chats"
# The driver's stored session for him was revoked; it signs in again on next use.
rm -f "$SESSION"
kv as arjun web open chat:chief >/dev/null
kv as arjun web wait "$SAID" >/dev/null || fail "Arjun's chat came back without its history"
# Leaving took his roles; a link an owner made gives back the ones he had, no more.
[[ "$(roles_of)" == "$roles" ]] || fail "Arjun came back with other roles: had $roles, has $(roles_of)"
kv as arjun web open engine/tasks >/dev/null
kv as arjun web wait "$TITLE" >/dev/null || fail "Arjun's task isn't his after he came back"
expect_in "$(zoya_list)" "$ROW" "Zoya's chat with Arjun didn't come back when he did"
kv as zoya web open "$pair" >/dev/null
kv as zoya web wait "Proof g$RUN: see you Monday" >/dev/null || fail "Zoya's chat with Arjun came back without its history"
expect_in "$(kv as zoya web snapshot)" 'textbox "Message Arjun Rao"' \
  "Zoya's chat with Arjun didn't take her words again when he came back"
[[ "$(q "select count(*) from avalon_people")" == "$people" ]] || fail "bringing Arjun back made a second person"
pass "removing Arjun from his page in web Settings kept $task his, with no agent started on it, and closed Chief of staff's question to him, telling it once; his browser said his access ended and Zoya's chat with him left her list, read-only and refused, and her Message someone left him out; adding Arjun Rao again offered to bring him back, and that link brought back his level, chat history and task, and that chat"
