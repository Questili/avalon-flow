#!/usr/bin/env bash
# Give all open tasks to… The owner opens Zoya's page in Settings → Team and finds the offer with
# her count; over RPC Arjun can't give Zoya's tasks away. The owner gives everything she holds to
# Arjun: each task moves as one change, Arjun's phone gets one banner for all of them and no chat
# line, and Undo hands them back. Zoya then gives her own open tasks to Dev and back again.
source "$(dirname "$0")/lib.sh"
q() { kv db "$1" | tail -n +2 | tail -1; }
ZOYA="$(q "select person_id from avalon_people where display_name = 'Zoya Sheikh'")"
ARJUN="$(q "select person_id from avalon_people where display_name = 'Arjun Rao'")"
DEV="$(q "select person_id from avalon_people where display_name = 'Dev Malhotra'")"
CAPTURE="$ROOT/.t3/avalon-verify/${AVALON_VERIFY_INSTANCE:-default}/userdata/avalon-push-capture.jsonl"
TOKEN="$(node -e 'process.stdout.write(require("node:crypto").createHash("sha256").update("arjun-hand-"+process.argv[1]).digest("hex"))' "$RUN")"
kv as arjun rpc avalon.push.registerDevice "{\"token\":\"$TOKEN\",\"platform\":\"ios\",\"apsEnvironment\":\"development\"}" >/dev/null
# The task-move banners on his new phone, one body a line. Avalon's own notice of late or due-today
# work he now holds ("<agent> · Your tasks") is apart from the move: earlier scripts leave some.
moves() { [[ -f "$CAPTURE" ]] && node -e 'const [f,t]=process.argv.slice(1);for(const p of require("node:fs").readFileSync(f,"utf8").split("\n").filter(Boolean).map(JSON.parse))if(p.token===t&&p.payload?.aps?.alert?.title==="Tasks")console.log(p.payload.aps.alert.body)' "$CAPTURE" "$TOKEN" || true; }
banners() { moves | grep -c . || true; }
held() { q "select count(*) from avalon_records where register_id = 'work' and owner_kind = 'person' and owner_id = '$1' and state in ('open','doing','waiting')"; }
keys_of() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.stringify(JSON.parse(s).keys)))'; }
from() { printf '{"_tag":"person","personId":"%s"}' "$1"; }
open_count="$(held "$ZOYA")"
[[ "$open_count" -ge 1 ]] || fail "Zoya holds no open tasks to give"

kv as owner web open "/avalon?settings=team" >/dev/null
kv as owner web click --name "Zoya Sheikh" >/dev/null || fail "Settings → Team has no Zoya Sheikh to open"
kv as owner web click --name "Give all open tasks to…" >/dev/null ||
  fail "Zoya's page has no Give all open tasks to…"
kv as owner web wait "$open_count open task" >/dev/null || fail "the dialog didn't count her $open_count open tasks"

refused="$(kv as arjun rpc avalon.work.handOver "{\"from\":$(from "$ZOYA"),\"to\":$(from "$ARJUN")}" 2>&1 || true)"
[[ "$(held "$ZOYA")" == "$open_count" ]] || fail "Arjun gave Zoya's tasks away: $refused"

titles="$(q "select group_concat(title, char(31)) from avalon_records where register_id = 'work' and owner_kind = 'person' and owner_id = '$ZOYA' and state in ('open','doing','waiting')")"
# Message seq counts within a chat, so count what reached Arjun's own chats instead: any line naming
# one of her tasks, but Avalon's holder notice (kin-holder-…), which is about lateness, not the move.
named="$(node -e 'const q=String.fromCharCode(39);process.stdout.write(process.argv[1].split("\x1f").map((t)=>`instr(m.body, ${q}${t.replaceAll(q,q+q)}${q}) > 0`).join(" or "))' "$titles")"
in_chats() { q "select count(*) from avalon_messages m join avalon_chats c on c.chat_id = m.chat_id where c.kind = 'direct' and c.direct_key like '$ARJUN:%' and m.message_id not like 'kin-holder-%' and ($named)"; }
chats0="$(in_chats)"
banners0="$(banners)"
cseq0="$(q "select coalesce(max(seq), 0) from avalon_record_changes")"
keys="$(kv as owner rpc avalon.work.handOver "{\"from\":$(from "$ZOYA"),\"to\":$(from "$ARJUN")}" | keys_of)"
[[ "$(held "$ZOYA")" == 0 && "$(held "$ARJUN")" -ge "$open_count" ]] ||
  fail "after the hand-over Zoya still holds $(held "$ZOYA")"
changes="$(q "select count(*) from avalon_record_changes c join avalon_records r on r.record_id = c.record_id where c.seq > $cseq0 and r.owner_id = '$ARJUN' and c.fields_json like '%owner%' and c.actor_kind = 'person'")"
[[ "$changes" -ge "$open_count" ]] || fail "the moves weren't each recorded as a change ($changes)"
# A person's moves are told in one banner a minute after the last tap, never in a chat.
flush_news
for _ in $(seq 1 30); do
  (($(banners) > banners0)) && break
  sleep 1
done
told=$(($(banners) - banners0))
[[ "$told" == 1 ]] || fail "Arjun's phone got $told banners for the hand-over, not one: $(moves | tr '\n' ';')"
gave="Rhea Kapoor gave you $open_count tasks"
[[ "$open_count" == 1 ]] && gave="Rhea Kapoor gave you"
expect_in "$(moves | tail -1)" "$gave" "the hand-over's banner doesn't say what she gave him"
[[ "$(in_chats)" == "$chats0" ]] || fail "the hand-over posted a line in Arjun's chats"

kv as owner rpc avalon.work.handOver "{\"from\":$(from "$ARJUN"),\"to\":$(from "$ZOYA"),\"keys\":$keys}" >/dev/null
[[ "$(held "$ZOYA")" == "$open_count" ]] || fail "Undo didn't hand Zoya her tasks back"

mine="$(kv as zoya rpc avalon.work.handOver "{\"from\":$(from "$ZOYA"),\"to\":$(from "$DEV")}" | keys_of)"
[[ "$(held "$ZOYA")" == 0 ]] || fail "Zoya couldn't give her own tasks to Dev"
kv as owner rpc avalon.work.handOver "{\"from\":$(from "$DEV"),\"to\":$(from "$ZOYA"),\"keys\":$mine}" >/dev/null
[[ "$(held "$ZOYA")" == "$open_count" ]] || fail "her tasks didn't come back from Dev"
pass "the owner gave Zoya's $open_count open tasks to Arjun from her page, Arjun got one banner and no chat line, Undo put them back; Arjun couldn't; Zoya gave hers to Dev"
