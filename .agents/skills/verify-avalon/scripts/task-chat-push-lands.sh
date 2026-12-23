#!/usr/bin/env bash
# A message in a task's chat rings Zoya's phone once with that message; a tap through the phone
# app's own handler opens the task's chat at the message.
source "$(dirname "$0")/lib.sh"
TOKEN="$(node -e 'process.stdout.write(require("node:crypto").createHash("sha256").update(process.argv[1]).digest("hex"))' "push-$RUN")"
kv as zoya rpc avalon.push.registerDevice "{\"token\":\"$TOKEN\",\"platform\":\"ios\",\"apsEnvironment\":\"development\"}" >/dev/null
key="$(added owner tasks "{\"what\":\"Push check $RUN\",\"owner\":\"$(id_of zoya)\"}")"
discussed="$(kv as owner rpc avalon.work.discuss "{\"key\":\"$key\"}")"
chat="$(node -e 'const d = JSON.parse(process.argv[1]); if (d._tag !== "chat") process.exit(1); console.log(d.chat.chatId)' "$discussed")" \
  || fail "Discuss didn't open a chat for $key: $discussed"
sent="$(kv as owner rpc avalon.messages.send "{\"chatId\":\"$chat\",\"body\":\"Proof $RUN: use the new logo\",\"clientMessageId\":\"tp-m-$RUN\"}")"
mid="$(node -e 'const d = JSON.parse(process.argv[1]); if (!d.messageId) process.exit(1); console.log(d.messageId)' "$sent")" \
  || fail "the owner couldn't write in the task's chat: $sent"
flush_news
# The push that carries it, whatever else her phone is told meanwhile (the new task itself).
carrying() {
  kv push sent --json | jq -er --arg m "$mid" --arg d "${TOKEN:0:6}" \
    '[.[] | select(.device == $d and ((.landing // {}) | tostring | contains($m)))][0].n'
}
eventually carrying || fail "no push to Zoya's phone carries the message"
tap="$(keep push-tap.json kv push tap "$(carrying)" --to zoya)"
opens="$(node -e 'console.log(JSON.stringify(JSON.parse(process.argv[1]).opens))' "$tap")"
expect_in "$opens" "/chats/$chat?message=$mid" "a tap on the phone doesn't open the task's chat at the message (opens: $opens)"
# Earlier runs on a warm instance left Zoya other phones; count only this run's.
rang="$(node -e 'const [s, m, d] = process.argv.slice(1); console.log(JSON.parse(s).filter((p) => p.device === d && JSON.stringify(p.landing ?? {}).includes(m)).length)' "$(kv push sent --json)" "$mid" "${TOKEN:0:6}")"
[[ "$rang" == 1 ]] || fail "Zoya's phone rang $rang times for one message"
pass "one push to Zoya's phone carries message $mid, and the phone's tap opens $key's chat at it"
