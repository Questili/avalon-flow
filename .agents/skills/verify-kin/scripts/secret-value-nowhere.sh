#!/usr/bin/env bash
# Finance asks the owner for a password in their own chat with T3's request_secret, and the owner
# answers through T3's own secrets.answerRequest while her pages are open: the invented value is
# in the one file the tool promised, and in no database row, push, frame to a page or server log.
source "$(dirname "$0")/lib.sh"
HOME_DIR="$ROOT/.t3/kin-verify/${KIN_VERIFY_INSTANCE:-default}"
SECRET="Invented-Pa55-$RUN"
LABEL="Portal password $RUN"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
TOKEN="$(node -e 'process.stdout.write(require("node:crypto").createHash("sha256").update(process.argv[1]).digest("hex"))' "secret-$RUN")"
kv as owner rpc kin.push.registerDevice "{\"token\":\"$TOKEN\",\"platform\":\"ios\",\"apsEnvironment\":\"development\"}" >/dev/null

# The owner's page sits in her chat with Finance, where the card is drawn and answered.
kv as owner web open chat:finance >/dev/null
kv tool finance request_secret "{\"label\":\"$LABEL\",\"reason\":\"To file this month's return.\",\"delivery\":\"file\",\"timeoutMs\":110000}" --raw >"$OUT/turn.json" 2>&1 &
turn=$!
for _ in $(seq 1 240); do
  card="$(rows "select json_extract(state_json, '$.threadId') || ' ' || json_extract(state_json, '$.id') from kin_widgets where type = 'secret_request' and state_json like '%$LABEL%' and json_extract(state_json, '$.secretStatus') = 'pending'")"
  [[ -n "$card" ]] && break
  kill -0 "$turn" 2>/dev/null || break
  sleep 0.5
done
[[ -n "$card" ]] || fail "no pending secret card for \"$LABEL\" in the owner's chat: $(head -c 600 "$OUT/turn.json")"
read -r thread item <<<"$card"

answer="{\"threadId\":\"$thread\",\"turnItemId\":\"$item\",\"answer\":{\"type\":\"save\",\"secret\":\"$SECRET\"}}"
kv as owner wire secrets.answerRequest "$answer" --watch owner,meera --find "$SECRET" --settle 10 >"$OUT/wire.txt" 2>&1 \
  || fail "the owner's answer was refused: $(head -c 400 "$OUT/wire.txt")"
wait "$turn" || fail "Finance's turn did not finish: $(head -c 400 "$OUT/turn.json")"
file="$(node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).response.result.structuredContent; process.stdout.write(r.status === "saved" && r.file ? r.file : "")' "$OUT/turn.json")" \
  || fail "request_secret's answer isn't a saved file: $(head -c 400 "$OUT/turn.json")"
[[ -n "$file" && "$(cat "$file")" == "$SECRET" ]] || fail "the promised file doesn't hold the value"
expect_not_in "$(cat "$OUT/turn.json")" "$SECRET" "the agent's tool answer carries the value, not just its file"
expect_row "select 1 from kin_widgets where type = 'secret_request' and state_json like '%$LABEL%' and json_extract(state_json, '$.secretStatus') = 'saved'" \
  "the card in the owner's chat doesn't say it was saved"

# Open pages: each watched page counts the frames that held the value, after it saw the card change.
for who in owner meera; do
  line="$(grep "\"person\":\"$who\"" "$OUT/wire.txt")" || fail "no wire count for $who: $(cat "$OUT/wire.txt")"
  expect_in "$line" '"found":0' "$who's open page was sent the value"
done
expect_not_in "$(grep '"person":"owner"' "$OUT/wire.txt")" '"framesIn":0,' "the owner's page saw nothing change, so it proves nothing"
expect_not_in --allow-empty "$(kv push sent --json)" "$SECRET" "a push carries the value"
# Everything this instance keeps on disk: database and its log, settings, secrets, the server's log.
hits="$(grep -rlaF -- "$SECRET" "$HOME_DIR" 2>/dev/null | grep -vxF -- "$file" || true)"
[[ -z "$hits" ]] || fail "the value is stored outside its file: $hits"
pass "the value went to $(basename "$file") only: no row, push, page frame or log line holds it"
