#!/usr/bin/env bash
# A comment on Zoya's task rings her phone once, and the push carries the exact comment; a tap
# through the phone app's own handler opens the task.
source "$(dirname "$0")/lib.sh"
TOKEN="$(node -e 'process.stdout.write(require("node:crypto").createHash("sha256").update(process.argv[1]).digest("hex"))' "push-$RUN")"
kv as zoya rpc kin.push.registerDevice "{\"token\":\"$TOKEN\",\"platform\":\"ios\",\"apsEnvironment\":\"development\"}" >/dev/null
# News from before (the seed's own task changes) goes out first, so the comment is news alone.
flush_news
comment="$(kv as owner rpc kin.work.comment "{\"key\":\"W-1\",\"clientRequestId\":\"c-$RUN\",\"body\":\"Proof $RUN: use the new logo\"}")"
cid="$(sed -n 's/.*"commentId":"\([^"]*\)".*/\1/p' <<<"$comment")"
[[ -n "$cid" ]] || fail "the owner couldn't comment on W-1: $comment"
flush_news
for _ in $(seq 1 30); do contains "$(kv push sent --json)" "$cid" && break; sleep 0.5; done
tap="$(keep push-tap.json kv push tap last --to zoya)"
expect_in "$tap" "\"$cid\"" "Zoya's push doesn't carry the comment"
expect_in "$tap" '"recordKind": "task"' "the push doesn't land on a task"
opens="$(node -e 'console.log(JSON.stringify(JSON.parse(process.argv[1]).opens))' "$tap")"
expect_in "$opens" '/work/W-1"' "a tap on the phone doesn't open W-1 (opens: $opens)"
[[ "$(kv push sent --json | grep -c "\"$cid\"")" == 1 ]] || fail "Zoya's phone rang more than once for one comment"
# The phone opens the task by the push's subject and doesn't read `landing`, so no client scrolls
# to the comment yet (apps/mobile/.../kinPushPayload.ts).
contains "$opens" "$cid" || known "the phone's tap opens W-1, not comment $cid: no client reads the push's landing"
pass "one push to Zoya's phone carries comment $cid, and the phone's tap opens W-1"
