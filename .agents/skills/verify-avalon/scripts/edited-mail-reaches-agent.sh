#!/usr/bin/env bash
# The owner edits Finance's mail card and sends it: the edited words go out, and Finance's next
# turn is told those words, not just that sending started.
source "$(dirname "$0")/lib.sh"
SUBJECT="Proof $RUN: retainer note"
WORDS="Edited $RUN: the retainer renews on the 1st."
kv tool finance avalon_connection_call "{\"connection\":\"hello@ambermill.example\",\"tool\":\"mail_send\",\"arguments\":{\"to\":[\"anita@orbitdental.example\"],\"subject\":\"$SUBJECT\",\"body\":\"Original words $RUN\"},\"reason\":\"owner asked\"}" >/dev/null
kv as owner web open chat:finance >/dev/null
kv as owner web wait "$SUBJECT" >/dev/null || fail "no mail card in the owner's chat"
kv as owner web click --name More --within "$SUBJECT" >/dev/null
kv as owner web click --name Edit --role menuitem >/dev/null
kv as owner web type --name "Mail message" "$WORDS" >/dev/null
kv as owner web click --name "Send with edits" --within "$SUBJECT" >/dev/null
for _ in $(seq 1 20); do contains "$(kv mail sent --json)" "$WORDS" && break; sleep 0.5; done
expect_in "$(keep mail.json kv mail sent --json)" "\"body\": \"$WORDS\"" "the edited words didn't go out"
expect_not_in "$(kv mail sent --json)" "\"body\": \"Original words $RUN\"" "the unedited mail went out"
told="$(keep agent-prompt.txt kv prompt wait "$WORDS" --timeout 60)" || fail "Finance's next turn never heard the edited words"
expect_in "$told" "What went, as edited by Rhea Kapoor:" "Finance wasn't told the mail went as Rhea Kapoor edited it"
# The send's state is Avalon's own line above the quoted event, so read the whole prompt for it.
prompt="$ROOT/$(sed -n 's/^(prompt \(.*\))$/\1/p' <<<"$told")"
expect_in "$(cat "$prompt")" "it was edited and confirmed, and the email was sent." "Finance wasn't told the edited mail was sent"
pass "the edited mail went out with the owner's words, and Finance's next turn quoted them"
