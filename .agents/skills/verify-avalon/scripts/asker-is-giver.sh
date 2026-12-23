#!/usr/bin/env bash
# Whoever asked gives the task: Zoya asks Chief of staff to give Arjun one, and it reads as asked by
# Zoya, tells Arjun in her name, and handed back goes to her with a line saying so. "me" in a turn is
# the person who asked: the owner, then Zoya, never the agent.
source "$(dirname "$0")/lib.sh"
TITLE="Proof g$RUN: resize the clinic photos"
people_of() { record owner tasks "$1" | jq -r '[.blocks[] | select(._tag == "record")][0].row.cells | "\(.owner.who[0].name)|\(.asked_by.who[0].name)"'; }
add() { # <turn of> <with>
  local out id
  out="$(agent_does chief "[{\"do\":\"add\",\"kind\":\"tasks\",\"with\":$2}]" --as-turn-of "$1" --say "Please track this.")"
  id="$(jq -r '.response.result.structuredContent.saved[0].id // empty' <<<"$out")"
  [[ -n "$id" ]] || fail "Chief of staff couldn't add a task in $1's turn: $out"
  echo "$id"
}
told() { # <person> <words>: how many of their own chats' messages say so
  rows "select count(*) from avalon_messages m join avalon_chats c on c.chat_id = m.chat_id where c.direct_key like '$(id_of "$1"):%' and m.body like '%$2%'"
}
task="$(add zoya "{\"what\":\"$TITLE\",\"owner\":\"Arjun Rao\"}")"
[[ "$(people_of "$task")" == "Arjun Rao|Zoya Sheikh" ]] || fail "$task reads $(people_of "$task"), not Arjun's asked by Zoya"
arjun_told() { [[ "$(told arjun "Zoya Sheikh gave you task “${TITLE}”")" == 1 ]]; }
eventually arjun_told || fail "Arjun wasn't told once, in Zoya's name"
kv as arjun web open "engine/tasks?record=$task" >/dev/null
kv as arjun web wait "$TITLE" >/dev/null || fail "Arjun can't open $task"
expect_in "$(kv as arjun web snapshot --full)" "Zoya Sheikh" "Arjun's task doesn't name who asked"
acted arjun "[{\"do\":\"edit\",\"id\":\"$task\",\"with\":{\"owner\":\"$(id_of zoya)\"}}]" >/dev/null
[[ "$(people_of "$task")" == "Zoya Sheikh|"* ]] || fail "handed back, $task isn't Zoya's: $(people_of "$task")"
zoya_told() { [[ "$(told zoya "Arjun Rao gave task “${TITLE}” back to you")" == 1 ]]; }
eventually zoya_told || fail "Zoya wasn't told once that it came back"

mine="$(add owner "{\"what\":\"Proof g$RUN: book the fair stand\",\"owner\":\"me\"}")"
[[ "$(people_of "$mine")" == "Rhea Kapoor|Rhea Kapoor" ]] || fail "\"me\" in the owner's turn reads $(people_of "$mine")"
hers="$(add zoya "{\"what\":\"Proof g$RUN: pick the stand colours\",\"owner\":\"me\"}")"
[[ "$(people_of "$hers")" == "Zoya Sheikh|Zoya Sheikh" ]] || fail "\"me\" in Zoya's turn reads $(people_of "$hers")"
pass "$task was asked by Zoya, told Arjun in her name and came back to her; \"me\" gave $mine to the owner and $hers to Zoya"
