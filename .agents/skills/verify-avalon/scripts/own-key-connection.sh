#!/usr/bin/env bash
# Zoya (a member) and Dev (a lead) each add a key connection of their own in Settings and have
# Chief ask for its new key on the private card in their own chat. Only that person can answer;
# the value lands only as their connection's key. Chief uses it in their own chat and nowhere
# else; the owner and Meera see it and may remove it, but can't re-key or use it. A server that
# needs no key is theirs to add too, and a removed connection takes no key.
source "$(dirname "$0")/lib.sh"
HOME_DIR="$ROOT/.t3/avalon-verify/${AVALON_VERIFY_INSTANCE:-default}"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
SECRETS="$(dirname "$(find "$HOME_DIR" -type d -name secrets -print -quit)")/secrets"
[[ -d "$SECRETS" ]] || fail "no secrets directory under $HOME_DIR"
PROOF="${SECRET_PROOF_DIR:-}"
shot() {
  kv as "$1" web screenshot "$PROOF/$2-1440-light.png" --width 1440 --light >/dev/null
  kv as "$1" web screenshot "$PROOF/$2-390-dark.png" --width 390 --dark >/dev/null
}
result_of() { node -e 'for (const line of require("fs").readFileSync(process.argv[1], "utf8").split("\n")) { try { const r = JSON.parse(line); if (r.name === process.argv[2]) { const v = process.argv[3].split(".").reduce((a, k) => a?.[k], r); process.stdout.write(typeof v === "string" ? v : JSON.stringify(v ?? "")); break } } catch {} }' "$1" "$2" "$3"; }
tool_err() { local r; r="$(result_of "$1" "$2" response)"; printf '%s' "${r:-$(head -c 600 "$1")}"; }
id_of() { kv people | awk -F'\t' -v k="$1" '$1 == k { print $3 }'; }
answer_as() { kv as "$1" rpc secrets.answerRequest "{\"threadId\":\"$2\",\"turnItemId\":\"$3\",\"answer\":{\"type\":\"save\",\"secret\":\"Wrong-$RUN\"}}" 2>&1 || true; }
# Drain any queued event in $who's direct chat with Chief before asking for a key card so the
# turn carries only $who's direct message.
drain_direct_lane() {
  local who="$1" person chief chat
  person="$(id_of "$who")"
  chief="$(rows "select agent_id from avalon_agents where lower(display_name) = 'chief' limit 1")"
  [[ -n "$person" && -n "$chief" ]] || return 0
  chat="$(rows "select c.chat_id from avalon_chats c join avalon_chat_members a on a.org_id = c.org_id and a.chat_id = c.chat_id and a.principal_kind = 'agent' and a.agent_id = '$chief' and a.left_at is null join avalon_chat_members p on p.org_id = c.org_id and p.chat_id = c.chat_id and p.principal_kind = 'person' and p.person_id = '$person' and p.left_at is null where c.kind = 'direct' limit 1")"
  [[ -n "$chat" ]] || return 0
  for _ in 1 2 3; do
    [[ -n "$(rows "select 1 from avalon_events where agent_id = '$chief' and state = 'queued' and json_extract(json, '$.chatId') = '$chat' limit 1")" ]] || break
    printf '%s' '{"calls":[],"reply":"Ready."}' >"$OUT/script-drain-$who.json"
    kv tool chief --script "$OUT/script-drain-$who.json" --as-turn-of "$who" >/dev/null
  done
}

owner="$(id_of owner)"
kv vendor set '{"tools":[{"name":"pickups_list","description":"List booked pickups.","verdicts":{"sendsMoney":"no"}}]}' >/dev/null

own_key() {
  local who="$1" person label old secret added connection card thread item awaiting chat
  person="$(id_of "$who")"
  label="Courier $who $RUN"
  old="Old-Invented-$who-$RUN"
  secret="cr-Invented-Key-$who-$RUN"

  added="$(kv as "$who" rpc avalon.connections.mineAdd "{\"service\":\"custom\",\"label\":\"$label\",\"url\":\"$(kv vendor url)\",\"auth\":\"key\",\"key\":\"$old\"}")"
  connection="$(node -e 'const v = JSON.parse(process.argv[1]); process.stdout.write((v.keyConnections ?? []).find((c) => c.label === process.argv[2])?.connectionId ?? "")' "$added" "$label")"
  [[ -n "$connection" ]] || fail "$who's own connection wasn't added: $added"
  expect_not_in "$added" "$old" "adding answered with the key"
  expect_row "select 1 from avalon_connections where connection_id = '$connection' and person_id = '$person'" "the connection isn't $who's"
  expect_row "select 1 from avalon_operations where operation = 'connections.ownAdded' and actor_id = '$person' and target = '$connection'" \
    "adding isn't recorded as $who's"

  # The owner and Meera see it, whose and on, with no key; they can't re-key, read or use it.
  for boss in owner meera; do
    view="$(kv as "$boss" rpc avalon.connections.list)"
    expect_in "$view" "$label" "$boss doesn't see $who's connection"
    expect_not_in "$view" "$old" "$boss's list carries $who's key"
    rekey="{\"connectionId\":\"$connection\",\"key\":\"Boss-$RUN\"}"
    expect_in "$(kv as "$boss" rpc avalon.connections.setKey "$rekey" 2>&1 || true)" "not_found" "$boss could replace $who's key"
    expect_in "$(kv as "$boss" rpc avalon.connections.get "{\"connectionId\":\"$connection\"}" 2>&1 || true)" "not_found" "$boss could open $who's connection"
  done
  printf '%s' "{\"calls\":[{\"name\":\"avalon_connection_call\",\"arguments\":{\"connection\":\"$label\",\"tool\":\"pickups_list\",\"arguments\":{},\"reason\":\"Pickups.\"}},{\"name\":\"avalon_connection_key\",\"arguments\":{\"connection\":\"$label\",\"reason\":\"It expired.\"}}]}" >"$OUT/script-owner.json"
  kv tool chief --script "$OUT/script-owner.json" --as-turn-of owner --raw >"$OUT/turn-owner.json" 2>&1 || true
  for tool in avalon_connection_call avalon_connection_key; do
    [[ "$(result_of "$OUT/turn-owner.json" $tool response.result.isError)" == true ]] \
      || fail "the owner's agent got through $tool on $who's connection: $(head -c 600 "$OUT/turn-owner.json")"
  done
  expect_no_row "select 1 from avalon_widgets where type = 'secret_request' and json_extract(state_json, '$.use.label') = '$label'" \
    "a card for $who's key was drawn outside $who's chat"

  # Chief, in their own chat: uses it, then asks for the new key on the card.
  drain_direct_lane "$who"
  printf '%s' "{\"calls\":[{\"name\":\"avalon_connection_call\",\"arguments\":{\"connection\":\"$label\",\"tool\":\"pickups_list\",\"arguments\":{},\"reason\":\"Pickups.\"}},{\"name\":\"avalon_connection_key\",\"arguments\":{\"connection\":\"$label\",\"reason\":\"It expired; make a new one in the courier portal.\"}}]}" >"$OUT/script-$who.json"
  kv tool chief --script "$OUT/script-$who.json" --as-turn-of "$who" --hold 3 --raw >"$OUT/turn-$who.json" 2>&1 &
  local turn=$!
  card=""
  for _ in $(seq 1 240); do
    card="$(rows "select json_extract(state_json, '$.threadId') || ' ' || json_extract(state_json, '$.id') || ' ' || awaiting_json || ' ' || chat_id from avalon_widgets where type = 'secret_request' and json_extract(state_json, '$.use.label') = '$label' and json_extract(state_json, '$.secretStatus') = 'pending'")"
    [[ -n "$card" ]] && break
    kill -0 "$turn" 2>/dev/null || break
    sleep 0.5
  done
  [[ -n "$card" ]] || fail "no pending key card for $who: $(tool_err "$OUT/turn-$who.json" avalon_connection_key)"
  read -r thread item awaiting chat <<<"$card"
  [[ "$awaiting" == "[\"$person\"]" ]] || fail "$who's key card waits on $awaiting"
  expect_no_row "select 1 from avalon_chat_members where chat_id = '$chat' and principal_kind = 'person' and left_at is null and person_id <> '$person'" \
    "$who's key card sits in a chat someone else reads"
  if [[ "$who" == zoya && -n "$PROOF" ]]; then
    kv as zoya web open chat:chief >/dev/null
    kv as zoya web wait "Courier zoya $RUN" --timeout 20 >/dev/null || true
    shot zoya member-card-pending
  fi

  for other in owner meera zoya dev; do
    [[ "$other" == "$who" ]] && continue
    expect_in "$(answer_as "$other" "$thread" "$item")" "not_found" "$other could answer $who's key card"
  done
  kv as "$who" wire secrets.answerRequest "{\"threadId\":\"$thread\",\"turnItemId\":\"$item\",\"answer\":{\"type\":\"save\",\"secret\":\"$secret\"}}" \
    --watch "$who,owner" --find "$secret" --settle 8 >"$OUT/wire-$who.txt" 2>&1 \
    || fail "$who's own answer was refused: $(head -c 400 "$OUT/wire-$who.txt")"
  wait "$turn" || fail "Chief's turn for $who did not finish: $(head -c 400 "$OUT/turn-$who.json")"
  [[ "$(result_of "$OUT/turn-$who.json" avalon_connection_call response.result.isError)" != true ]] \
    || fail "Chief couldn't use $who's connection in $who's chat: $(tool_err "$OUT/turn-$who.json" avalon_connection_call)"
  [[ "$(result_of "$OUT/turn-$who.json" avalon_connection_key response.result.structuredContent.status)" == saved ]] \
    || fail "avalon_connection_key didn't save for $who: $(tool_err "$OUT/turn-$who.json" avalon_connection_key)"
  expect_not_in "$(cat "$OUT/turn-$who.json")" "$secret" "Chief's turn saw $who's value"
  # pickups_list was judged "wait for a tap" with no model to judge it; the tap is the person's alone.
  [[ "$(rows "select awaiting_json from avalon_widgets where type = 'choice' and chat_id = '$chat' and state_json like '%on $label?%'")" == "[\"$person\"]" ]] \
    || fail "the call on $who's connection doesn't wait on $who alone"
  expect_row "select 1 from avalon_operations where operation = 'connections.keyReplaced' and via = 'secret-card' and actor_id = '$person' and target = '$connection'" \
    "the key change isn't recorded as $who's, from the card"
  expect_not_in "$(rows "select args_json || ifnull(error, '') from avalon_operations where target = '$connection'")" "$secret" "the operations record holds the value"
  for watcher in "$who" owner; do
    line="$(grep "\"person\":\"$watcher\"" "$OUT/wire-$who.txt")" || fail "no wire count for $watcher"
    expect_in "$line" '"found":0' "$watcher's open page was sent $who's value"
  done
  rm -f "$HOME_DIR"/verify/turns/*.result.json
  hits="$(grep -rlaF -- "$secret" "$HOME_DIR" 2>/dev/null || true)"
  [[ "$hits" == "$SECRETS/kin-connection-$connection.bin" ]] \
    || fail "$who's value isn't only the connection's key on disk: ${hits:-nowhere}"
  if [[ "$who" == zoya && -n "$PROOF" ]]; then
    kv as zoya web open chat:chief >/dev/null
    shot zoya member-card-answered
    kv as zoya web open /settings/avalon-connections >/dev/null
    kv as zoya web wait "Courier zoya $RUN" --timeout 20 >/dev/null
    shot zoya member-connections
    kv as owner web open /settings/avalon-connections >/dev/null
    kv as owner web wait "Courier zoya $RUN" --timeout 20 >/dev/null
    shot owner owner-sees-member-connection
  fi
  pass "$who: added, used and re-keyed in their own chat only; the value is only $label's key"

  OWN_CONNECTION="$connection"
}

own_key zoya
zoya_conn="$OWN_CONNECTION"
own_key dev
dev_conn="$OWN_CONNECTION"

# The owner removes Zoya's: the row and its key file go, recorded as the owner's.
kv as owner rpc avalon.connections.remove "{\"connectionId\":\"$zoya_conn\"}" >/dev/null
expect_no_row "select 1 from avalon_connections where connection_id = '$zoya_conn' and removed_at is null" "the owner's remove left Zoya's connection"
[[ ! -e "$SECRETS/kin-connection-$zoya_conn.bin" ]] || fail "Zoya's key outlived the owner's remove"
expect_row "select 1 from avalon_operations where operation = 'connections.ownRemoved' and actor_id = '$owner' and target = '$zoya_conn'" \
  "the owner's remove isn't recorded"
# Dev removes his own.
kv as dev rpc avalon.connections.mineRemove "{\"connectionId\":\"$dev_conn\"}" >/dev/null
expect_no_row "select 1 from avalon_connections where connection_id = '$dev_conn' and removed_at is null" "Dev's remove left his connection"
[[ ! -e "$SECRETS/kin-connection-$dev_conn.bin" ]] || fail "Dev's key outlived his remove"
expect_row "select 1 from avalon_operations where operation = 'connections.ownRemoved' and actor_id = '$(id_of dev)' and target = '$dev_conn'" \
  "Dev's remove isn't recorded"
pass "the owner removed Zoya's and Dev removed his own; each key went with it"

# A removed connection takes no key: Zoya's re-key after the owner's remove fails and writes nothing.
if kv as zoya rpc avalon.connections.mineSetKey "{\"connectionId\":\"$zoya_conn\",\"key\":\"Late-Invented-$RUN\"}" >/dev/null 2>&1; then
  fail "a removed connection of Zoya's took a key"
fi
[[ ! -e "$SECRETS/kin-connection-$zoya_conn.bin" ]] || fail "a re-key brought a removed connection's key back"

# A server of her own that needs no key: added, listed as hers, removed.
keyless="$(kv as zoya rpc avalon.connections.mineAdd "{\"service\":\"custom\",\"label\":\"Notes zoya $RUN\",\"url\":\"$(kv vendor url)\"}")"
keyless_conn="$(node -e 'const v = JSON.parse(process.argv[1]); process.stdout.write(v.keyConnections.find((c) => c.label === process.argv[2])?.connectionId ?? "")' "$keyless" "Notes zoya $RUN")"
[[ -n "$keyless_conn" ]] || fail "Zoya couldn't add a server that needs no key: $keyless"
expect_row "select 1 from avalon_connections where connection_id = '$keyless_conn' and person_id = '$(id_of zoya)' and auth = 'none'" \
  "Zoya's keyless server isn't hers"
kv as zoya rpc avalon.connections.mineRemove "{\"connectionId\":\"$keyless_conn\"}" >/dev/null
pass "a removed connection took no key, and Zoya added and removed a server that needs none"
