#!/usr/bin/env bash
# A brand-new agent gets a check-in from Scheduled; the owner level finds it there under Everyone's, a
# member has neither that list nor the button, and Run now wakes the agent once. The app's old Check-ins
# address opens Settings on the reader's Profile, over the chats.
source "$(dirname "$0")/lib.sh"
AGENT="Ops $RUN"
MODEL='{"instanceId":"kinVerifyScript","model":"script"}'
created="$(kv as owner rpc kin.lead.create "{\"name\":\"$AGENT\",\"domain\":\"ops-$RUN\",\"charter\":\"Keeps vendors and the office running.\",\"model\":$MODEL}")"
agent_id="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).agentId)' "$created")"
kv as owner web open /settings/check-ins >/dev/null
eventually on_page owner "Edit name" || fail "the old Check-ins address opened no Settings"
[[ "$(kv as owner web snapshot | head -1)" == "# /kin?settings=profile" ]] ||
  fail "the old Check-ins address didn't open Settings on the owner's Profile, over the chats"
kv as owner web open scheduled >/dev/null
kv as owner web click --name "Add check-in" >/dev/null || fail "Scheduled has no Add check-in"
kv as owner web type --name Name "Round $RUN" >/dev/null
kv as owner web click --name Agent >/dev/null
kv as owner web click --name "$AGENT" --role option >/dev/null
kv as owner web click --name "Save check-in" >/dev/null
kv as owner web wait "Round $RUN" >/dev/null || fail "the new check-in isn't listed"
for person in owner meera; do
  kv as "$person" web open scheduled >/dev/null
  kv as "$person" web click --name "Everyone's" >/dev/null || fail "$person's Scheduled has no Everyone's"
  kv as "$person" web wait "Round $RUN" >/dev/null || fail "$person's Scheduled doesn't list the check-in"
  expect_in "$(kv as "$person" web snapshot | grep -F "Round $RUN")" "· $AGENT" "the check-in doesn't name the new agent"
done
# A member's Scheduled is hers alone.
kv as zoya web open scheduled >/dev/null
kv as zoya web wait "Ask an agent in a chat to remind you" >/dev/null || fail "Zoya's Scheduled never loaded"
member="$(kv as zoya web snapshot)"
for hidden in "Add check-in" "Everyone's" "Round $RUN"; do
  expect_not_in "$member" "$hidden" "Zoya's Scheduled shows the owners' part"
done
schedule="$(kv as owner rpc kin.checkIns.list | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);process.stdout.write(r.checkIns.find(c=>c.title===process.argv[1])?.scheduleId??"")})' "Round $RUN")"
[[ -n "$schedule" ]] || fail "kin.checkIns.list doesn't have the new check-in"
task="$(rows "select task_id from kin_schedules where schedule_id = '$schedule'")"
# Let any work already queued on save settle before counting wakes separately from Run now.
for _ in $(seq 1 120); do
  pending="$(rows "select 1 from kin_trigger_inbox where fire_id like 'ns:$task:%' and consumed_at is null
    union all select 1 from kin_events where agent_id = '$agent_id' and state in ('queued', 'claimed')")"
  [[ -z "$pending" ]] && break
  sleep 0.5
done
[[ -z "$pending" ]] || fail "$AGENT still had a check-in queued a minute after it was saved"
woken() { rows "select count(*) from kin_wakeups where agent_id = '$agent_id'"; }
before="$(woken)"
[[ "$before" == 0 ]] || fail "saving the check-in woke $AGENT $before time(s) before Run now"
kv as owner rpc kin.checkIns.act "{\"scheduleId\":\"$schedule\",\"action\":\"run_now\"}" >/dev/null
# The wake-up Run now starts: the one that took the press's own slot.
tapped() { rows "select w.status from kin_events e join kin_wakeups w on w.wakeup_id = e.wakeup_id
  where e.agent_id = '$agent_id' and json_extract(e.json, '$.checkIn.slot') like '%:tap:%'"; }
for _ in $(seq 1 120); do
  [[ "$(tapped)" == completed ]] && break
  sleep 0.5
done
[[ "$(tapped)" == completed ]] || fail "Run now didn't complete a wake-up for $AGENT (last: $(tapped))"
[[ "$(woken)" == $((before + 1)) ]] || fail "Run now woke $AGENT $(($(woken) - before)) times, not once"
pass "$AGENT got a check-in from Scheduled, listed for Rhea and Meera only, and Run now woke it once"
