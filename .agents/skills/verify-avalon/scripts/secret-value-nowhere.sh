#!/usr/bin/env bash
# The owner's Finance replaces a connection's key on T3's secret card (avalon_connection_key). Only
# the owner can answer: a co-owner's and a member's session get the same "not found" as for a card
# that doesn't exist. The one-use reference is spent inside the same call and saved as that
# connection's key, so the invented value is on disk once, in that key's store entry, and in no
# file, other store entry, database row, tool answer, push, frame to a page or log. Then Zoya, a
# member, asks for her own key in her own chat: every way to ask is refused, no card is drawn and
# nothing new lands under secrets/.
source "$(dirname "$0")/lib.sh"
HOME_DIR="$ROOT/.t3/avalon-verify/${AVALON_VERIFY_INSTANCE:-default}"
SECRETS="$HOME_DIR/userdata/secrets"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
TOKEN="$(node -e 'process.stdout.write(require("node:crypto").createHash("sha256").update(process.argv[1]).digest("hex"))' "secret-$RUN")"
kv as owner rpc avalon.push.registerDevice "{\"token\":\"$TOKEN\",\"platform\":\"ios\",\"apsEnvironment\":\"development\"}" >/dev/null
[[ -d "$SECRETS" ]] || SECRETS="$(dirname "$(find "$HOME_DIR" -type d -name secrets -print -quit)")/secrets"
[[ -d "$SECRETS" ]] || fail "no secrets directory under $HOME_DIR"
listing() { (cd "$SECRETS" && find . -type f | sort); }

# The tool's answer from a `--raw` turn: field $2 of the first result named $1.
result_of() { node -e 'for (const line of require("fs").readFileSync(process.argv[1], "utf8").split("\n")) { try { const r = JSON.parse(line); if (r.name === process.argv[2]) { const v = process.argv[3].split(".").reduce((a, k) => a?.[k], r); process.stdout.write(typeof v === "string" ? v : JSON.stringify(v ?? "")); break } } catch {} }' "$1" "$2" "$3"; }
tool_err() { local r; r="$(result_of "$1" "$2" response)"; printf '%s' "${r:-$(head -c 600 "$1")}"; }
answer_as() { kv as "$1" rpc secrets.answerRequest "{\"threadId\":\"$thread\",\"turnItemId\":\"$2\",\"answer\":{\"type\":\"save\",\"secret\":\"Wrong-$RUN\"}}" 2>&1 || true; }

# Earlier scripts or clock/timezone moves can leave a queued pulse or ask notice in Finance's
# owner-chat lane; drain it first so this turn carries only the owner's direct message.
drain_owner_lane() {
  local agent="$1" id
  id="$(rows "select agent_id from avalon_agents where lower(display_name) = lower('$agent') limit 1")"
  [[ -n "$id" ]] || return 0
  for _ in 1 2 3; do
    [[ -n "$(rows "select 1 from avalon_events e join avalon_leads l on l.org_id = e.org_id and l.agent_id = e.agent_id where e.agent_id = '$id' and e.state = 'queued' and (coalesce(json_extract(e.json, '$.chatId'), '') = coalesce(l.owner_chat_id, '') or (e.tag in ('pulse', 'watchdog', 'deferral.due') and not (e.tag = 'pulse' and (e.dedupe_key like 'quote_unanswered:%' or e.dedupe_key like 'renewal_due:%')))) limit 1")" ]] || break
    printf '%s' '{"calls":[],"reply":"Ready."}' >"$OUT/script-drain.json"
    kv tool "$agent" --script "$OUT/script-drain.json" --as-turn-of owner >/dev/null
  done
}

# --- The owner replaces ShipBob's key on the card. ---
secret="phx-Invented-Key-$RUN"
label="ShipBob $RUN"
kv vendor set '{"tools":[{"name":"pickups_list","description":"List booked pickups.","verdicts":{"sendsMoney":"no"}}]}' >/dev/null
added="$(kv as owner rpc avalon.connections.add "{\"service\":\"custom\",\"label\":\"$label\",\"url\":\"$(kv vendor url)\",\"auth\":\"key\",\"key\":\"Old-Invented-$RUN\"}")"
connection="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).connection.connectionId)' "$added")"
[[ -n "$connection" ]] || fail "the key connection wasn't added: $added"

drain_owner_lane finance
printf '%s' "{\"calls\":[{\"name\":\"avalon_connection_key\",\"arguments\":{\"connection\":\"$label\",\"reason\":\"It expired; make a new one in ShipBob.\"}}]}" >"$OUT/script-owner.json"
kv tool finance --script "$OUT/script-owner.json" --as-turn-of owner --hold 3 --raw >"$OUT/turn-owner.json" 2>&1 &
turn=$!
card=""
for _ in $(seq 1 240); do
  card="$(rows "select json_extract(state_json, '$.threadId') || ' ' || json_extract(state_json, '$.id') || ' ' || awaiting_json || ' ' || chat_id from avalon_widgets where type = 'secret_request' and json_extract(state_json, '$.use.label') = '$label' and json_extract(state_json, '$.secretStatus') = 'pending'")"
  [[ -n "$card" ]] && break
  kill -0 "$turn" 2>/dev/null || break
  sleep 0.5
done
[[ -n "$card" ]] || fail "no pending key card: $(head -c 600 "$OUT/turn-owner.json")"
read -r thread item awaiting chat <<<"$card"
owner="$(kv people | awk -F'\t' '$1 == "owner" { print $3 }')"
[[ "$awaiting" == "[\"$owner\"]" ]] || fail "the key card waits on $awaiting"
expect_no_row "select 1 from avalon_chat_members where chat_id = '$chat' and principal_kind = 'person' and left_at is null and person_id <> '$owner'" \
  "the key card sits in a chat someone else reads"
expect_no_row "select 1 from avalon_widgets where widget_id = 'kin-secret-request:$item' and json_extract(state_json, '$.lifetime') is not null" \
  "the key card promises a file"
if [[ -n "${SECRET_PROOF_DIR:-}" ]]; then
  kv as owner web view --width 390 >/dev/null
  kv as owner web open chat:finance >/dev/null
  kv as owner web screenshot "$SECRET_PROOF_DIR/owner-key-card-pending-390.png" >/dev/null
fi

missing="$(answer_as owner "turn-item:secret-request:none-$RUN")"
expect_in "$missing" "not_found" "a made-up card isn't refused as missing"
for other in meera zoya; do
  [[ "$(answer_as "$other" "$item")" == "$missing" ]] || fail "$other answering the owner's card isn't told it doesn't exist"
done

kv as owner wire secrets.answerRequest "{\"threadId\":\"$thread\",\"turnItemId\":\"$item\",\"answer\":{\"type\":\"save\",\"secret\":\"$secret\"}}" \
  --watch owner,meera --find "$secret" --settle 10 >"$OUT/wire-owner.txt" 2>&1 \
  || fail "the owner's own answer was refused: $(head -c 400 "$OUT/wire-owner.txt")"
wait "$turn" || fail "Finance's turn did not finish: $(head -c 400 "$OUT/turn-owner.json")"
[[ "$(result_of "$OUT/turn-owner.json" avalon_connection_key response.result.structuredContent.status)" == saved ]] \
  || fail "avalon_connection_key didn't save: $(tool_err "$OUT/turn-owner.json" avalon_connection_key)"
expect_not_in "$(cat "$OUT/turn-owner.json")" "$secret" "the agent's turn saw the value"
expect_row "select 1 from avalon_widgets where widget_id = 'kin-secret-request:$item' and json_extract(state_json, '$.secretStatus') = 'saved'" \
  "the key card doesn't say it was saved"
expect_row "select 1 from avalon_operations where operation = 'connections.keyReplaced' and via = 'secret-card' and actor_id = '$owner'" \
  "the key change isn't recorded as the owner's, from the card"
if [[ -n "${SECRET_PROOF_DIR:-}" ]]; then
  kv as owner web open chat:finance >/dev/null
  kv as owner web screenshot "$SECRET_PROOF_DIR/owner-key-card-answered-390.png" >/dev/null
fi

for watcher in owner meera; do
  line="$(grep "\"person\":\"$watcher\"" "$OUT/wire-owner.txt")" || fail "no wire count for $watcher: $(cat "$OUT/wire-owner.txt")"
  expect_in "$line" '"found":0' "$watcher's open page was sent the value"
done
expect_not_in --allow-empty "$(kv push sent --json)" "$secret" "a push carries the value"
rm -f "$HOME_DIR"/verify/turns/*.result.json
hits="$(grep -rlaF -- "$secret" "$HOME_DIR" 2>/dev/null || true)"
[[ "$hits" == "$SECRETS/kin-connection-$connection.bin" ]] \
  || fail "the value isn't only the connection's key on disk: ${hits:-nowhere}"
# T3's ref salt stays; a request's own value or file must not.
[[ -z "$(cd "$SECRETS" && find . -type f \( -name 'secret-request-*' ! -name 'secret-request-salt.bin' -o -path './files/*' \))" ]] \
  || fail "a secret request's value or file outlived the call: $(listing)"
pass "owner: only the owner could answer; the value went straight to $label's key and nowhere else"

# --- Zoya, a member, asks in her own chat: refused every way, nothing stored. ---
before="$(listing)"
zoya_secret="Invented-Zoya-$RUN"
printf '%s' "{\"calls\":[{\"name\":\"request_secret\",\"arguments\":{\"label\":\"Courier portal password $RUN\",\"reason\":\"To book the pickup.\",\"delivery\":\"file\"}},{\"name\":\"request_secret\",\"arguments\":{\"label\":\"Courier portal password $RUN\",\"reason\":\"To book the pickup.\"}},{\"name\":\"request_secret\",\"arguments\":{\"label\":\"Courier portal password $RUN\",\"reason\":\"To book the pickup.\",\"value\":\"$zoya_secret\"}},{\"name\":\"avalon_connection_key\",\"arguments\":{\"connection\":\"$label\",\"reason\":\"It expired.\"}}]}" >"$OUT/script-zoya.json"
kv tool finance --script "$OUT/script-zoya.json" --as-turn-of zoya --raw >"$OUT/turn-zoya.json" 2>&1 \
  || fail "Zoya's turn failed: $(head -c 400 "$OUT/turn-zoya.json")"
saved="$(node -e 'let n = 0; for (const line of require("fs").readFileSync(process.argv[1], "utf8").split("\n")) { try { const r = JSON.parse(line); if (r.name && r.response?.result !== undefined && r.response.result.isError !== true) n++ } catch {} } process.stdout.write(String(n))' "$OUT/turn-zoya.json")"
[[ "$saved" == 0 ]] || fail "a secret tool ran on Zoya's turn: $(head -c 600 "$OUT/turn-zoya.json")"
expect_no_row "select 1 from avalon_widgets where type = 'secret_request' and state_json like '%Courier portal password $RUN%'" \
  "a secret card was drawn for Zoya"
[[ "$(listing)" == "$before" ]] || fail "something new under secrets/ after Zoya's turn: $(diff <(echo "$before") <(listing))"
# A value typed into chat is in the chat already; what matters is that nothing saved it apart.
hits="$(grep -rlaF -- "$zoya_secret" "$SECRETS" 2>/dev/null || true)"
[[ -z "$hits" ]] || fail "Zoya's pasted value was saved apart: $hits"
pass "member: request_secret (file, reference, pasted) and avalon_connection_key were refused; no card, no file"
