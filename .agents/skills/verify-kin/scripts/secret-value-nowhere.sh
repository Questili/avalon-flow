#!/usr/bin/env bash
# Finance asks for a password with T3's request_secret, first the owner and then Zoya (a member),
# each in their own chat with it. Only the person asked can answer: the owner's session and
# another member's get the same "not found" as for a card that doesn't exist. The asking turn
# finds the invented value in the one file the tool promised, the file is gone when the turn
# ends, and the value is in no database row, push, frame to a page or server log.
source "$(dirname "$0")/lib.sh"
HOME_DIR="$ROOT/.t3/kin-verify/${KIN_VERIFY_INSTANCE:-default}"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
TOKEN="$(node -e 'process.stdout.write(require("node:crypto").createHash("sha256").update(process.argv[1]).digest("hex"))' "secret-$RUN")"
kv as owner rpc kin.push.registerDevice "{\"token\":\"$TOKEN\",\"platform\":\"ios\",\"apsEnvironment\":\"development\"}" >/dev/null

# The tool's answer from a `--raw` turn: field $2 of the first result named $1.
result_of() { node -e 'for (const line of require("fs").readFileSync(process.argv[1], "utf8").split("\n")) { try { const r = JSON.parse(line); if (r.name === process.argv[2]) { const v = process.argv[3].split(".").reduce((a, k) => a?.[k], r); process.stdout.write(typeof v === "string" ? v : JSON.stringify(v ?? "")); break } } catch {} }' "$OUT/turn-$who.json" "$1" "$2"; }
answer_as() { kv as "$1" rpc secrets.answerRequest "{\"threadId\":\"$thread\",\"turnItemId\":\"$2\",\"answer\":{\"type\":\"save\",\"secret\":\"Wrong-$RUN\"}}" 2>&1 || true; }

ask() {
  who="$1"
  local secret="Invented-Pa55-$who-$RUN" label="Portal password $who $RUN" person card
  person="$(kv people | awk -F'\t' -v who="$who" '$1 == who { print $3 }')"
  [[ -n "$person" ]] || fail "no seeded person $who"
  # The turn asks, then reads the promised file, as the asking agent would.
  printf '%s' "{\"calls\":[{\"name\":\"request_secret\",\"arguments\":{\"label\":\"$label\",\"reason\":\"To file this month's return.\",\"delivery\":\"file\",\"timeoutMs\":110000}},{\"name\":\"file_read\",\"arguments\":{\"path\":\"\$from:0:file\"}}]}" >"$OUT/script-$who.json"
  kv tool finance --script "$OUT/script-$who.json" --as-turn-of "$who" --hold 3 --raw >"$OUT/turn-$who.json" 2>&1 &
  turn=$!
  card=""
  for _ in $(seq 1 240); do
    card="$(rows "select json_extract(state_json, '$.threadId') || ' ' || json_extract(state_json, '$.id') || ' ' || awaiting_json || ' ' || chat_id from kin_widgets where type = 'secret_request' and state_json like '%$label%' and json_extract(state_json, '$.secretStatus') = 'pending'")"
    [[ -n "$card" ]] && break
    kill -0 "$turn" 2>/dev/null || break
    sleep 0.5
  done
  [[ -n "$card" ]] || fail "no pending secret card for $who: $(head -c 600 "$OUT/turn-$who.json")"
  read -r thread item awaiting chat <<<"$card"
  [[ "$awaiting" == "[\"$person\"]" ]] || fail "$who's card waits on $awaiting"
  expect_no_row "select 1 from kin_chat_members where chat_id = '$chat' and principal_kind = 'person' and left_at is null and person_id <> '$person'" \
    "$who's card sits in a chat someone else reads"

  # Anyone but the person asked is told what a made-up card says.
  local missing; missing="$(answer_as "$who" "turn-item:secret-request:none-$RUN")"
  expect_in "$missing" "not_found" "a made-up card isn't refused as missing"
  local others=(owner arjun)
  [[ "$who" == owner ]] && others=(meera arjun)
  for other in "${others[@]}"; do
    [[ "$(answer_as "$other" "$item")" == "$missing" ]] || fail "$other answering $who's card isn't told it doesn't exist"
  done

  kv as "$who" wire secrets.answerRequest "{\"threadId\":\"$thread\",\"turnItemId\":\"$item\",\"answer\":{\"type\":\"save\",\"secret\":\"$secret\"}}" \
    --watch owner,meera --find "$secret" --settle 10 >"$OUT/wire-$who.txt" 2>&1 \
    || fail "$who's own answer was refused: $(head -c 400 "$OUT/wire-$who.txt")"
  wait "$turn" || fail "Finance's turn did not finish: $(head -c 400 "$OUT/turn-$who.json")"
  file="$(result_of request_secret response.result.structuredContent.file)"
  [[ "$(result_of request_secret response.result.structuredContent.status)" == saved && -n "$file" ]] \
    || fail "request_secret's answer for $who isn't a saved file: $(head -c 400 "$OUT/turn-$who.json")"
  expect_not_in "$(grep '"name":"request_secret"' "$OUT/turn-$who.json")" "$secret" "the tool answer carries the value, not just its file"
  if [[ "$who" == owner ]]; then
    [[ "$(result_of file_read response.text)" == "$secret" ]] || fail "the owner's asking turn can't read its file"
  else
    # A teammate's turn runs confined: no files, so not even her own agent reads the value yet.
    [[ -n "$(result_of file_read error)" ]] || fail "$who's confined turn read a file"
    known "$who's own agent can't read the value: a confined turn has no files"
  fi
  [[ ! -e "$file" ]] || fail "the value's file outlived $who's turn"
  expect_row "select 1 from kin_widgets where widget_id = 'kin-secret-request:$item' and json_extract(state_json, '$.secretStatus') = 'saved'" \
    "$who's card doesn't say it was saved"

  # Open pages: each watched page counts the frames that held the value.
  for watcher in owner meera; do
    line="$(grep "\"person\":\"$watcher\"" "$OUT/wire-$who.txt")" || fail "no wire count for $watcher: $(cat "$OUT/wire-$who.txt")"
    expect_in "$line" '"found":0' "$watcher's open page was sent $who's value"
  done

  # The owner's agent, in a turn of its own after hers, finds nothing at that path.
  printf '%s' "{\"calls\":[{\"name\":\"file_read\",\"arguments\":{\"path\":\"$file\"}}]}" >"$OUT/read-$who.json"
  kv tool chief --script "$OUT/read-$who.json" --raw >"$OUT/read-$who.out" 2>&1 || fail "Chief's turn failed: $(head -c 300 "$OUT/read-$who.out")"
  expect_not_in "$(cat "$OUT/read-$who.out")" "$secret" "another agent's later turn read $who's value"

  expect_not_in --allow-empty "$(kv push sent --json)" "$secret" "a push carries $who's value"
  # The scripted agent keeps its turns' answers under verify/turns, as a model keeps its own context.
  rm -f "$HOME_DIR"/verify/turns/*.result.json
  local hits; hits="$(grep -rlaF -- "$secret" "$HOME_DIR" 2>/dev/null || true)"
  [[ -z "$hits" ]] || fail "$who's value is stored on disk after the turn: $hits"
  pass "$who: only $who could answer; the value reached the asking turn's file only, and that file went with the turn"
}

ask owner
ask zoya
