#!/usr/bin/env bash
# Zoya messages Arjun from New: one chat, opened again the same; only the two of them read it, and it says so.
# Sent outside Arjun's working hours, her message rings his phone while Kin's own line to him at the
# same hour alerts quietly: a teammate is a person, not Kin.
source "$(dirname "$0")/lib.sh"
CAPTURE="$ROOT/.t3/kin-verify/${KIN_VERIFY_INSTANCE:-default}/userdata/kin-push-capture.jsonl"
ARJUN="$(kv people | awk '$1 == "arjun" { print $NF }')"
ZOYA="$(kv people | awk '$1 == "zoya" { print $NF }')"
json() { node -e 'process.stdout.write(String(JSON.parse(process.argv[1])[process.argv[2]]))' "$1" "$2"; }
chat="$(json "$(kv as zoya rpc kin.chats.withPerson "{\"personId\":\"$ARJUN\"}")" chatId)"
[[ "$(json "$(kv as arjun rpc kin.chats.withPerson "{\"personId\":\"$ZOYA\"}")" chatId)" == "$chat" ]] ||
  fail "Arjun's way in opened a second chat"
# 20:00 on Arjun's clock, after his 10:00 to 18:00 and before quiet hours (Etc/GMT-N is UTC+N).
ARJUN_ZONE="$(kv db "select time_zone from kin_people where person_id = '$ARJUN'" | tail -1)"
trap 'kv as owner rpc kin.people.updateProfile "{\"personId\":\"$ARJUN\",\"timeZone\":\"$ARJUN_ZONE\",\"workHours\":null}" >/dev/null' EXIT
# The instance's now (its clock may have moved ahead of the host's), as ISO.
now_iso() { kv clock show | sed -E 's/.* · ([0-9T:-]+Z) UTC .*/\1/'; }
EVENING="$(node -e 'let n=((20-new Date(process.argv[1]).getUTCHours())%24+24)%24;if(n>14)n-=24;process.stdout.write(n===0?"Etc/GMT":`Etc/GMT${n>0?"-":"+"}${Math.abs(n)}`)' "$(now_iso)")"
kv as owner rpc kin.people.updateProfile "{\"personId\":\"$ARJUN\",\"timeZone\":\"$EVENING\",\"workHours\":{\"days\":[0,1,2,3,4,5,6],\"start\":\"10:00\",\"end\":\"18:00\"}}" >/dev/null
TOKEN="$(node -e 'process.stdout.write(require("node:crypto").createHash("sha256").update("arjun-"+process.argv[1]).digest("hex"))' "$RUN")"
kv as arjun rpc kin.push.registerDevice "{\"token\":\"$TOKEN\",\"platform\":\"ios\",\"apsEnvironment\":\"development\"}" >/dev/null
# `<count> <sounds> <passive>` of the pushes to his device whose banner holds the text.
alerts() {
  [[ -f "$CAPTURE" ]] || { echo "0 0 0"; return; }
  node -e '
const [file, token, text] = process.argv.slice(1);
const hits = require("node:fs").readFileSync(file, "utf8").split("\n").filter(Boolean).map(JSON.parse)
  .filter((p) => p.token === token && (p.payload?.aps?.alert?.body ?? "").includes(text));
const aps = hits.map((p) => p.payload.aps);
process.stdout.write(`${hits.length} ${aps.filter((a) => a.sound !== undefined).length} ${aps.filter((a) => a["interruption-level"] === "passive").length}`);' "$CAPTURE" "$TOKEN" "$1"
}
wait_alert() { for _ in $(seq 1 30); do [[ "$(alerts "$1")" != "0 0 0" ]] && return 0; sleep 1; done; }
# Lines he wrote in the last ten minutes would let Kin's line ring: put them out of reach.
kv clock advance 11m >/dev/null
# Kin's own line to him alerts quietly, so these are hours outside his work.
VAN="Proof $RUN: the van comes at nine."
expect_in "$(kv tool chief kin_relay "{\"to\":\"Arjun Rao\",\"text\":\"$VAN\"}" --as-turn-of owner)" "kin_relay: ok" \
  "the owner's relay to Arjun was refused"
wait_alert "$VAN"
[[ "$(alerts "$VAN")" == "1 0 1" ]] || fail "Kin's line to Arjun outside his hours wasn't one quiet alert ($(alerts "$VAN")), so the ring below proves nothing"
kv as zoya rpc kin.messages.send "{\"chatId\":\"$chat\",\"clientMessageId\":\"pair-$RUN\",\"body\":\"Lunch at one? $RUN\"}" >/dev/null
wait_alert "Lunch at one? $RUN"
[[ "$(alerts "Lunch at one? $RUN")" == "1 1 0" ]] ||
  fail "Zoya's message didn't ring Arjun's phone once outside his hours ($(alerts "Lunch at one? $RUN"))"
page="{\"chatId\":\"$chat\",\"beforeSeq\":100000,\"limit\":50}"
expect_in "$(kv as arjun rpc kin.chat.history "$page")" "Lunch at one? $RUN" "Arjun can't read Zoya's message"
for person in owner meera dev; do
  expect_in "$(kv as "$person" rpc kin.chat.history "$page" 2>&1 || true)" "not_found" "$person reads their chat"
done
expect_in "$(kv as zoya rpc kin.chats.withPerson "{\"personId\":\"$ZOYA\"}" 2>&1 || true)" "invalid_state" "Zoya opened a chat with herself"
# On the web: New offers it, and the chat names the only two readers.
kv as zoya web open chat:chief >/dev/null
# The "+" names only what this person's menu offers; every version starts "New chat".
kv as zoya web click --name "New chat" >/dev/null
kv as zoya web click --name "Message someone" >/dev/null
kv as zoya web wait "Only you and they can read it." >/dev/null || fail "the picker doesn't say who reads the chat"
kv as zoya web click --name "Arjun Rao" >/dev/null
kv as zoya web wait "Only you two can read this." >/dev/null || fail "the chat doesn't say only the two of them read it"
expect_in "$(kv as zoya web snapshot --full)" "Lunch at one? $RUN" "the picker opened another chat"
pass "Zoya and Arjun share one chat; owner, Meera and Dev can't read it; the chat says so; it rang Arjun at 20:00 his time while Kin's line to him was quiet"
