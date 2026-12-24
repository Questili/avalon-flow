#!/usr/bin/env bash
# Each person's hours, on their own clock. Zoya works 10:00 to 18:00 and it is 20:00 where she
# is; Arjun works the same hours and it is 12:00 where he is. The owner's relay reaches both
# chats now: Arjun's phone rings, Zoya's gets a quiet alert (no sound). Her quiet hours are hers
# alone to set. At 10:00 her time nothing arrives again.
source "$(dirname "$0")/lib.sh"
q() { kv db "$1" | tail -n +2 | tail -1; }
CAPTURE="$ROOT/.t3/avalon-verify/${AVALON_VERIFY_INSTANCE:-default}/userdata/avalon-push-capture.jsonl"
ZOYA="$(q "select person_id from avalon_people where display_name = 'Zoya Sheikh'")"
ARJUN="$(q "select person_id from avalon_people where display_name = 'Arjun Rao'")"
HOURS='{"days":[0,1,2,3,4,5,6],"start":"10:00","end":"18:00"}'
# A line to someone who wrote in that chat in the last 10 minutes answers them and rings as asked.
kv clock advance 11m >/dev/null
EVENING="$(zone_at 20)"
NOON="$(zone_at 12)"
kv as owner rpc avalon.people.updateProfile "{\"personId\":\"$ZOYA\",\"timeZone\":\"$EVENING\",\"workHours\":$HOURS}" >/dev/null
kv as owner rpc avalon.people.updateProfile "{\"personId\":\"$ARJUN\",\"timeZone\":\"$NOON\",\"workHours\":$HOURS}" >/dev/null
trap 'for id in "$ZOYA" "$ARJUN"; do kv as owner rpc avalon.people.updateProfile "{\"personId\":\"$id\",\"timeZone\":\"Asia/Kolkata\",\"workHours\":null}" >/dev/null; done' EXIT
# Only she sets her quiet hours: the owner can't.
refused="$(kv as owner rpc avalon.people.updateProfile "{\"personId\":\"$ZOYA\",\"quietHours\":{\"from\":\"21:00\",\"to\":\"07:00\"}}" 2>&1 || true)"
expect_in "$refused" "Only they can set their quiet hours" "the owner set Zoya's quiet hours for her"
ZTOKEN="$(node -e 'process.stdout.write(require("node:crypto").createHash("sha256").update("zoya-"+process.argv[1]).digest("hex"))' "$RUN")"
ATOKEN="$(node -e 'process.stdout.write(require("node:crypto").createHash("sha256").update("arjun-"+process.argv[1]).digest("hex"))' "$RUN")"
kv as zoya rpc avalon.push.registerDevice "{\"token\":\"$ZTOKEN\",\"platform\":\"ios\",\"apsEnvironment\":\"development\"}" >/dev/null
kv as arjun rpc avalon.push.registerDevice "{\"token\":\"$ATOKEN\",\"platform\":\"ios\",\"apsEnvironment\":\"development\"}" >/dev/null
# `<count> <sounds> <passive>` of the pushes to one device whose banner holds the text.
alerts() {
  [[ -f "$CAPTURE" ]] || { echo "0 0 0"; return; }
  node -e '
const [file, token, text] = process.argv.slice(1);
const hits = require("node:fs").readFileSync(file, "utf8").split("\n").filter(Boolean).map(JSON.parse)
  .filter((p) => p.token === token && (p.payload?.aps?.alert?.body ?? "").includes(text));
const aps = hits.map((p) => p.payload.aps);
process.stdout.write(`${hits.length} ${aps.filter((a) => a.sound !== undefined).length} ${aps.filter((a) => a["interruption-level"] === "passive").length}`);' "$CAPTURE" "$1" "$2"
}
wait_alert() { for _ in $(seq 1 30); do [[ "$(alerts "$1" "$2")" != "0 0 0" ]] && return 0; sleep 1; done; }

# A line read on another screen before it is sent never rings (AvalonPushSender re-checks unread at
# dispatch). An earlier script on this instance may have left their web on their chat, which reads
# each line as it lands; so neither of them is looking at it when it arrives.
kv as arjun web open engine/tasks >/dev/null
kv as zoya web open engine/tasks >/dev/null

TO_ARJUN="Proof h$RUN: the deck review is at 15:00."
out="$(kv tool chief avalon_relay "{\"to\":\"Arjun Rao\",\"text\":\"$TO_ARJUN\"}" --as-turn-of owner)"
expect_in "$out" "avalon_relay: ok" "the relay to Arjun was refused: $out"
[[ "$(q "select count(*) from avalon_messages where body = '$TO_ARJUN'")" == 1 ]] ||
  fail "the relay to Arjun, in his working hours, didn't land now"
wait_alert "$ATOKEN" "$TO_ARJUN"
[[ "$(alerts "$ATOKEN" "$TO_ARJUN")" == "1 1 0" ]] || fail "Arjun's phone didn't ring once in his hours ($(alerts "$ATOKEN" "$TO_ARJUN"))"

TO_ZOYA="Proof z$RUN: the clinic sent new photos for the shortlist."
out="$(kv tool chief avalon_relay "{\"to\":\"Zoya Sheikh\",\"text\":\"$TO_ZOYA\"}" --as-turn-of owner)"
expect_in "$out" "avalon_relay: ok" "the relay to Zoya was refused: $out"
expect_in "$out" "Sent in Zoya Sheikh's chat with you" "the agent wasn't told it reached Zoya now"
[[ "$(q "select count(*) from avalon_messages where body = '$TO_ZOYA'")" == 1 ]] ||
  fail "the relay to Zoya, outside her working hours, didn't land in her chat now"
[[ "$(q "select count(*) from avalon_held_posts where body like '%$TO_ZOYA%'")" == 0 ]] || fail "the relay to Zoya was held"
wait_alert "$ZTOKEN" "$TO_ZOYA"
[[ "$(alerts "$ZTOKEN" "$TO_ZOYA")" == "1 0 1" ]] ||
  fail "Zoya's phone didn't get one quiet alert outside her hours ($(alerts "$ZTOKEN" "$TO_ZOYA"))"

# Her day starts: the clock crosses 10:00 in the zone she has been in all along; nothing arrives again.
hour_in() {
  local now
  now="$(now_iso)" || exit 1
  node -e 'process.stdout.write(new Intl.DateTimeFormat("en-GB",{timeZone:process.argv[1],hour:"2-digit",hourCycle:"h23"}).format(new Date(process.argv[2])))' "$1" "$now"
}
before="$(hour_in "$EVENING")"
kv clock advance 855m >/dev/null
after="$(hour_in "$EVENING")"
((10#$before >= 18 && 10#$after >= 10 && 10#$after < 18)) ||
  fail "the clock didn't cross 10:00 on Zoya's clock (from $before:xx to $after:xx)"
sleep 10 # the held-post sweep runs on its next tick; nothing must post
[[ "$(q "select count(*) from avalon_messages where body = '$TO_ZOYA'")" == 1 ]] || fail "the relay reached Zoya's chat more than once"
[[ "$(alerts "$ZTOKEN" "$TO_ZOYA" | cut -d' ' -f1)" == 1 ]] || fail "Zoya's phone was told again at the start of her day"
pass "Arjun at 12:00 his time got it now with a ring; Zoya at 20:00 hers got it now with one quiet alert and nothing again at 10:00; only she sets her quiet hours"
