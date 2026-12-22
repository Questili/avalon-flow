#!/usr/bin/env bash
# A message in a task's chat rings Zoya's phone once with that message; a tap through the phone
# app's own handler opens the task's chat at the message.
source "$(dirname "$0")/lib.sh"
TOKEN="$(node -e 'process.stdout.write(require("node:crypto").createHash("sha256").update(process.argv[1]).digest("hex"))' "push-$RUN")"
kv as zoya rpc avalon.push.registerDevice "{\"token\":\"$TOKEN\",\"platform\":\"ios\",\"apsEnvironment\":\"development\"}" >/dev/null
ZOYA_ID="$(kv people | awk -F'\t' '$1=="zoya"{print $3}')"
[[ -n "$ZOYA_ID" ]] || fail "seeded person zoya not found"
created="$(kv as owner rpc avalon.work.create "{\"title\":\"Push check $RUN\",\"owner\":{\"_tag\":\"person\",\"personId\":\"$ZOYA_ID\"},\"clientRequestId\":\"tp-create-$RUN\"}")"
key="$(node -e 'const d = JSON.parse(process.argv[1]); if (!d.key) process.exit(1); console.log(d.key)' "$created")" \
  || fail "the owner couldn't give Zoya a task: $created"
# News from before (the new task itself) goes out first, so the message is news alone.
flush_news
discussed="$(kv as owner rpc avalon.work.discuss "{\"key\":\"$key\"}")"
chat="$(node -e 'const d = JSON.parse(process.argv[1]); if (d._tag !== "chat") process.exit(1); console.log(d.chat.chatId)' "$discussed")" \
  || fail "Discuss didn't open a chat for $key: $discussed"
sent="$(kv as owner rpc avalon.messages.send "{\"chatId\":\"$chat\",\"body\":\"Proof $RUN: use the new logo\",\"clientMessageId\":\"tp-m-$RUN\"}")"
mid="$(node -e 'const d = JSON.parse(process.argv[1]); if (!d.messageId) process.exit(1); console.log(d.messageId)' "$sent")" \
  || fail "the owner couldn't write in the task's chat: $sent"
flush_news
for _ in $(seq 1 30); do contains "$(kv push sent --json)" "$mid" && break; sleep 0.5; done
tap="$(keep push-tap.json kv push tap last --to zoya)"
expect_in "$tap" "\"$mid\"" "Zoya's push doesn't carry the message"
opens="$(node -e 'console.log(JSON.stringify(JSON.parse(process.argv[1]).opens))' "$tap")"
expect_in "$opens" "/chats/$chat?message=$mid" "a tap on the phone doesn't open the task's chat at the message (opens: $opens)"
# Earlier runs on a warm instance left Zoya other phones; count only this run's.
rang="$(node -e 'const [s, m, d] = process.argv.slice(1); console.log(JSON.parse(s).filter((p) => p.device === d && JSON.stringify(p.landing ?? {}).includes(m)).length)' "$(kv push sent --json)" "$mid" "${TOKEN:0:6}")"
[[ "$rang" == 1 ]] || fail "Zoya's phone rang $rang times for one message"
pass "one push to Zoya's phone carries message $mid, and the phone's tap opens $key's chat at it"
