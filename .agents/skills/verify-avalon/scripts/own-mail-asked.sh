#!/usr/bin/env bash
# Zoya's own mailbox: mail in it raises nothing until she asks. A morning schedule of hers reads it,
# and once she says which mail to tell her of, only that wakes her agent, hers alone, until she stops it.
source "$(dirname "$0")/lib.sh"
q() { kv db "$1" | tail -n +2 | tail -1; }
DIR="$ROOT/.t3/avalon-verify/${AVALON_VERIFY_INSTANCE:-default}"
TURNS="$DIR/verify/turns"
BOX="zoya.$RUN@personal.example"

# She connects her own Gmail.
fake() {
  node --input-type=module -e '
    const [root, file, act, ...rest] = process.argv.slice(1);
    const { fileStore, makeFakeMail } = await import(`${root}/apps/server/src/avalon/connections/FakeMail.ts`);
    const fake = makeFakeMail(fileStore(file));
    if (act === "add") fake.addAccount({ provider: "google", address: rest[0], name: "Zoya" });
    else process.stdout.write(fake.approve(rest[1], rest[0]));
  ' "$ROOT" "$DIR/userdata/avalon-fake-mail.json" "$@"
}
fake add "$BOX"
url="$(kv as zoya rpc avalon.connections.mineSignInStart '{"service":"google","returnTo":"web","another":true}' | jq -r .authorizationUrl)"
kv as zoya rpc avalon.connections.mineSignInFinish "$(jq -nc --arg response "$(fake approve "$BOX" "$url")" '{$response}')" >/dev/null
mail() { kv mail deliver --to "$BOX" --from "$1" --subject "$2" --body "$3" >/dev/null; }
turn() { [[ -f "$TURNS/$1.result.json" ]]; }
woken() { q "select count(*) from avalon_events where tag = 'deferral.due' and json_extract(json, '\$.mail') is not null"; }
# What an agent's run does: read her mailbox and say one line in her chat.
says() {
  jq -nc --arg box "$BOX" --arg text "$2" '{calls:[{name:"avalon_connection_call",arguments:{connection:$box,tool:"mail_list_threads",arguments:{max:5}}},{name:"avalon_send",arguments:{$text,level:"now"}}],reply:""}' >"$TURNS/$1.json"
}
before="$(woken)"

# "Every morning, tell me what my insurer wrote": an ordinary schedule of hers.
says "ins$RUN" "Your insurer moved the renewal to March. ($RUN)"
kv tool chief avalon_schedule "{\"what\":\"[kv:ins$RUN] Tell me what my insurer wrote.\",\"title\":\"Insurer mail\",\"at\":\"09:30\",\"days\":[0,1,2,3,4,5,6],\"chatId\":\"\$chat\"}" --as-turn-of zoya >/dev/null
mail "Harbour Insurance <care@harbour.example>" "Your renewal" "It moves to March."
kv clock set "tomorrow 09:31" >/dev/null
eventually --for 90 turn "ins$RUN" || fail "her morning schedule never read her mailbox"
expect_in "$(cat "$TURNS/ins$RUN.result.json")" "Your renewal" "her morning schedule couldn't read her own mailbox"
[[ "$(woken)" == "$before" ]] || fail "mail in her own mailbox woke an agent unasked"
# Gone again, so a second run's morning turn holds only its own script.
MORNING="$(q "select a.schedule_id from avalon_schedules a join scheduled_tasks t on t.prompt like '%ins$RUN%' and t.task_id like '%' || a.schedule_id where a.deleted_at is null")"
kv tool chief avalon_cancel "{\"itemId\":\"$MORNING\"}" --as-turn-of zoya >/dev/null

# She says which mail to tell her of. The one from before stays untold.
mail "Nisha Rao <nisha@kaveri.example>" "Old news $RUN" "From before."
says "nis$RUN" "Nisha says yes to the lease. ($RUN)"
WISH="[kv:nis$RUN] Tell me when Nisha answers."
set="$(kv tool chief avalon_schedule "{\"what\":\"$WISH\",\"title\":\"Nisha answers $RUN\",\"onMail\":true,\"chatId\":\"\$chat\"}" --as-turn-of zoya --raw 2>&1)"
expect_in "$set" "offer to undo it" "the agent isn't told what it set"
ID="$(q "select schedule_id from avalon_schedules where private_words_json like '%nis$RUN%' and deleted_at is null")"
[[ -n "$ID" ]] || fail "nothing was set"
looked() { [[ "$(q "select json_extract(own_mail_json, '\$.read') from avalon_schedules where schedule_id = '$ID'")" != "{}" ]]; }
eventually --for 60 looked || fail "her mailbox was never looked at"
[[ "$(woken)" == "$before" ]] || fail "mail from before she asked was told"

mail "Shop <news@offers.example>" "Sale $RUN" "Everything must go."
mail "Nisha Rao <nisha@kaveri.example>" "Re: lease $RUN" "Yes, from June."
kv clock advance 61m >/dev/null
eventually --for 90 turn "nis$RUN" || fail "Nisha's answer never reached her agent"
event="$(q "select json from avalon_events where tag = 'deferral.due' and json like '%lease $RUN%'")"
expect_in "$event" "Re: lease $RUN" "the wake doesn't hold Nisha's mail"
for other in "Sale $RUN" "Old news $RUN"; do expect_not_in "$event" "$other" "the wake holds a mail she didn't ask for"; done
[[ "$(q "select c.direct_key like '$(id_of zoya):%' from avalon_messages m join avalon_chats c on c.chat_id = m.chat_id where m.body like 'Nisha says yes%($RUN)'")" == 1 ]] || fail "it wasn't told in her own chat"

# She sees it under Scheduled. The owner sees that something private is set, and T3's own list no more.
expect_in "$(keep zoya.json kv as zoya rpc avalon.scheduled.list '{"scope":"mine"}')" "Nisha answers $RUN" "Scheduled doesn't show it to her"
others="$(keep owner.json kv as owner rpc avalon.scheduled.list '{"scope":"everyone"}')"
expect_in "$others" "Private schedule" "the owner doesn't see that one exists"
expect_not_in "$others" "Nisha" "the owner reads what she asked for"
expect_no_row "select 1 from scheduled_tasks where title || prompt like '%Nisha%'" "T3's Scheduled tasks list holds her words"

# Stopped in chat, the next mail is hers alone again.
kv tool chief avalon_cancel "{\"itemId\":\"$ID\"}" --as-turn-of zoya >/dev/null
after="$(woken)"
mail "Nisha Rao <nisha@kaveri.example>" "Re: lease again $RUN" "One more thing."
kv clock advance 61m >/dev/null
sleep 10
[[ "$(woken)" == "$after" ]] || fail "mail still wakes the agent after she stopped it"
pass "her morning schedule reads her own mail; only the mail she asked for woke her agent, told in her chat alone, until she stopped it"
