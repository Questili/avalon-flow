#!/usr/bin/env bash
# A message in the chat of a task Zoya and the owner are on rings Zoya's phone once, and the push
# carries the exact message; a tap through the phone app's own handler opens that chat.
source "$(dirname "$0")/lib.sh"
ZOYA_ID="$(kv people | awk -F'\t' '$1=="zoya"{print $3}')"
[[ -n "$ZOYA_ID" ]] || fail "seeded person zoya not found"
TOKEN="$(node -e 'process.stdout.write(require("node:crypto").createHash("sha256").update(process.argv[1]).digest("hex"))' "push-$RUN")"
kv as zoya rpc kin.push.registerDevice "{\"token\":\"$TOKEN\",\"platform\":\"ios\",\"apsEnvironment\":\"development\"}" >/dev/null
created="$(kv as owner rpc kin.work.create "{\"title\":\"Push check $RUN\",\"owner\":{\"_tag\":\"person\",\"personId\":\"$ZOYA_ID\"},\"clientRequestId\":\"tp-create-$RUN\"}")"
key="$(sed -n 's/.*"key":"\(W-[0-9]*\)".*/\1/p' <<<"$created" | head -1)"
[[ -n "$key" ]] || fail "the owner couldn't make a task for Zoya: $created"
discussed="$(kv as owner rpc kin.work.discuss "{\"key\":\"$key\"}")"
chat="$(node -e 'const d=JSON.parse(process.argv[1]);if(d._tag!=="chat")process.exit(1);console.log(d.chat.chatId)' "$discussed")" \
  || fail "Discuss on $key didn't open its chat: $discussed"
# News from before (the task's own creation) goes out first, so the message is news alone.
flush_news
sent="$(kv as owner rpc kin.messages.send "{\"chatId\":\"$chat\",\"body\":\"Proof $RUN: use the new logo\",\"clientMessageId\":\"tp-m-$RUN\"}")"
mid="$(node -e 'console.log(JSON.parse(process.argv[1]).messageId ?? "")' "$sent")"
[[ -n "$mid" ]] || fail "the owner couldn't write in $key's chat: $sent"
flush_news
for _ in $(seq 1 30); do contains "$(kv push sent --json)" "$mid" && break; sleep 0.5; done
tap="$(keep push-tap.json kv push tap last --to zoya)"
expect_in "$tap" "\"$mid\"" "Zoya's push doesn't carry the message"
expect_in "$tap" "\"$chat\"" "the push doesn't land on $key's chat"
[[ "$(kv push sent --json | grep -c "\"$mid\"")" == 1 ]] || fail "Zoya's phone rang more than once for one message"
pass "one push to Zoya's phone carries message $mid in $key's chat, and lands on that chat"
