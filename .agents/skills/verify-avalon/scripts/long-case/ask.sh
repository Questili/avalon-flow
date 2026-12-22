#!/usr/bin/env bash
# ask.sh <run dir> <label> <person> <chat> <message> [wait-seconds]
# Types the message as <person> in <chat> (chat:chief, chat:finance), waits for every wake-up it
# started (and any they chain) to settle, and writes <run dir>/<label>.txt with wakeups, tokens,
# tool calls (full input + result head), new messages and cards.
set -u
ROOT=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)

cd "$ROOT"
kv() { node scripts/avalon-verify.ts --instance "${AVALON_VERIFY_INSTANCE:-longcase}" "$@"; }
q() { kv db "$1" | tail -1; }
RUN=$1 LABEL=$2 WHO=$3 CHAT=$4 MSG=$5 MAXWAIT=${6:-900}
mkdir -p "$RUN"
OUT=$RUN/$LABEL.txt
kv as "$WHO" web open "$CHAT" >/dev/null
since=$(q "select coalesce(max(rowid),0) from avalon_messages")
items=$(q "select coalesce(max(rowid),0) from orchestration_v2_projection_turn_items")
cards=$(q "select coalesce(max(rowid),0) from avalon_widgets")
wk=$(q "select coalesce(max(rowid),0) from avalon_wakeups")
echo "$since $items $cards $wk" > "$RUN/$LABEL.marks"
started=$SECONDS
if [[ -n "$MSG" ]]; then kv as "$WHO" web type "$MSG" --enter >/dev/null; fi
quiet=0
while (( SECONDS - started < MAXWAIT )); do
  sleep 5
  busy=$(q "select count(*) from avalon_wakeups where rowid > $wk and status = 'running'")
  nwk=$(q "select count(*) from avalon_wakeups where rowid > $wk")
  if [[ "$nwk" -gt 0 && "$busy" == 0 ]]; then quiet=$((quiet + 1)); else quiet=0; fi
  # Settled: no wake-up running for 20 s after at least one ran.
  (( quiet >= 4 )) && break
done
TOOK=$((SECONDS - started))
{
  echo "=== $LABEL as $WHO in $CHAT (${TOOK}s wall)"
  echo "SENT: $MSG"
  echo "--- wakeups (agent, model, status, secs, context_tokens, ending, why_code, tokens_json)"
  kv db "select l.name, w.model, w.status, (coalesce(w.ended_at,0)-w.started_at)/1000, w.context_tokens, w.ending, w.why_code, w.tokens_json from avalon_wakeups w join avalon_leads l on l.agent_id=w.agent_id where w.rowid > $wk order by w.rowid" | tail -n +2
  echo "--- tool calls ($(q "select count(*) from orchestration_v2_projection_turn_items where rowid > $items and type not in ('checkpoint','assistant_message','user_message','reasoning')"))"
  kv db "select rowid, json_extract(payload_json,'\$.status') st, json_extract(payload_json,'\$.toolName') tool, substr(json_extract(payload_json,'\$.input'),1,600) inp, replace(substr(coalesce(json_extract(payload_json,'\$.output.content'), json_extract(payload_json,'\$.output'), json_extract(payload_json,'\$.error'), ''),1,900), char(10), ' / ') out from orchestration_v2_projection_turn_items where rowid > $items and type not in ('checkpoint','assistant_message','user_message','reasoning') order by rowid" | tail -n +2 | while IFS=$'\t' read -r row st tool inp out; do
    echo "[$row] $tool ($st)"; echo "  IN:  $inp"; echo "  OUT: $out"; done
  echo "--- new messages (chat kind/title, author kind, body)"
  kv db "select m.rowid, c.kind, coalesce(c.title,''), m.author_kind, coalesce(m.author_person_id, m.author_agent_id, ''), replace(m.body, char(10), ' / ') from avalon_messages m join avalon_chats c on c.chat_id=m.chat_id and c.org_id=m.org_id where m.rowid > $since order by m.rowid" | tail -n +2
  echo "--- new cards"
  kv db "select widget_id, type, widget_class, coalesce(closed_at,'open'), substr(state_json,1,600) from avalon_widgets where rowid > $cards order by rowid" | tail -n +2
  echo "--- errors in dev.log since start (last 15)"
  grep -iE "error|fail" ".t3/avalon-verify/${AVALON_VERIFY_INSTANCE:-longcase}/verify/dev.log" | tail -15 | cut -c1-300
} > "$OUT" 2>&1
agentmsgs=$(q "select count(*) from avalon_messages where rowid > $since and author_kind = 'agent'")
tools=$(q "select count(*) from orchestration_v2_projection_turn_items where rowid > $items and type not in ('checkpoint','assistant_message','user_message','reasoning')")
nwk=$(q "select count(*) from avalon_wakeups where rowid > $wk")
printf '%s\t%s\t%s\twall=%ss\tagent_msgs=%s\ttool_calls=%s\twakeups=%s\n' "$LABEL" "$WHO" "$CHAT" "$TOOK" "$agentmsgs" "$tools" "$nwk" | tee -a "$RUN/turns.tsv"
