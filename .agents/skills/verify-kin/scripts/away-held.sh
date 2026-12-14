#!/usr/bin/env bash
# Away until a day. The owner marks Zoya away; Arjun can't. The owner's relay to her lands in her
# chat now, with no "arrives at" line in the owner's chat, and her phone gets a quiet alert (no
# sound). Her "I'm back" posts nothing again.
source "$(dirname "$0")/lib.sh"
q() { kv db "$1" | tail -n +2 | tail -1; }
CAPTURE="$ROOT/.t3/kin-verify/${KIN_VERIFY_INSTANCE:-default}/userdata/kin-push-capture.jsonl"
ZOYA="$(q "select person_id from kin_people where display_name = 'Zoya Sheikh'")"
# The instance's now (its clock may have moved ahead of the host's), as ISO.
now_iso() { kv clock show | sed -E 's/.* · ([0-9T:-]+Z) UTC .*/\1/'; }
BACK="$(node -e 'const d=new Date(Date.parse(process.argv[1])+3*864e5);process.stdout.write(d.toLocaleDateString("en-CA",{timeZone:"Asia/Kolkata"}))' "$(now_iso)")"
kv clock advance 11m >/dev/null
TOKEN="$(node -e 'process.stdout.write(require("node:crypto").createHash("sha256").update("zoya-away-"+process.argv[1]).digest("hex"))' "$RUN")"
kv as zoya rpc kin.push.registerDevice "{\"token\":\"$TOKEN\",\"platform\":\"ios\",\"apsEnvironment\":\"development\"}" >/dev/null
# `<count> <sounds> <passive>` of the pushes to her device whose banner holds the text.
alerts() {
  [[ -f "$CAPTURE" ]] || { echo "0 0 0"; return; }
  node -e '
const [file, token, text] = process.argv.slice(1);
const hits = require("node:fs").readFileSync(file, "utf8").split("\n").filter(Boolean).map(JSON.parse)
  .filter((p) => p.token === token && (p.payload?.aps?.alert?.body ?? "").includes(text));
const aps = hits.map((p) => p.payload.aps);
process.stdout.write(`${hits.length} ${aps.filter((a) => a.sound !== undefined).length} ${aps.filter((a) => a["interruption-level"] === "passive").length}`);' "$CAPTURE" "$TOKEN" "$1"
}

refused="$(kv as arjun rpc kin.people.updateProfile "{\"personId\":\"$ZOYA\",\"awayUntil\":\"$BACK\"}" 2>&1 || true)"
expect_not_in --allow-empty "$(q "select coalesce(away_until, '') from kin_people where person_id = '$ZOYA'")" "$BACK" \
  "Arjun marked Zoya away: $refused"
kv as owner rpc kin.people.updateProfile "{\"personId\":\"$ZOYA\",\"timeZone\":\"Asia/Kolkata\",\"awayUntil\":\"$BACK\"}" >/dev/null
[[ "$(q "select away_until from kin_people where person_id = '$ZOYA'")" == "$BACK" ]] ||
  fail "the owner's away day for Zoya wasn't saved"

TO_ZOYA="Proof a$RUN: the clinic sent the new photos."
notes() { q "select count(*) from kin_messages where body like 'Zoya Sheikh is away: it arrives at%'"; }
notes0="$(notes)"
out="$(kv tool chief kin_relay "{\"to\":\"Zoya Sheikh\",\"text\":\"$TO_ZOYA\"}" --as-turn-of owner)"
expect_in "$out" "kin_relay: ok" "the relay to Zoya was refused: $out"
expect_in "$out" "Sent in Zoya Sheikh's chat with you" "the agent wasn't told it reached Zoya now"
[[ "$(q "select count(*) from kin_messages where body = '$TO_ZOYA'")" == 1 ]] ||
  fail "the relay didn't land in Zoya's chat now while she is away"
[[ "$(notes)" == "$notes0" ]] ||
  fail "the owner's chat says the relay waits for Zoya"
for _ in $(seq 1 30); do [[ "$(alerts "$TO_ZOYA")" != "0 0 0" ]] && break; sleep 1; done
[[ "$(alerts "$TO_ZOYA")" == "1 0 1" ]] || fail "Zoya's phone didn't get one quiet alert while away ($(alerts "$TO_ZOYA"))"

# Back: nothing posts again.
kv as zoya rpc kin.people.updateProfile "{\"personId\":\"$ZOYA\",\"awayUntil\":null}" >/dev/null
[[ "$(q "select away_until is null from kin_people where person_id = '$ZOYA'")" == 1 ]] || fail "Zoya's I'm back didn't clear her away day"
sleep 10 # the held-post sweep runs on its next tick; nothing must post
[[ "$(q "select count(*) from kin_messages where body = '$TO_ZOYA'")" == 1 ]] || fail "after I'm back, the relay reached Zoya again"
[[ "$(alerts "$TO_ZOYA" | cut -d' ' -f1)" == 1 ]] || fail "after I'm back, Zoya's phone was told again"
pass "the owner marked Zoya away until $BACK (Arjun couldn't); the relay reached her chat now with one quiet alert; I'm back posted nothing again"
