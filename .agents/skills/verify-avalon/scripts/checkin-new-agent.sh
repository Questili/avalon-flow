#!/usr/bin/env bash
# A brand-new agent gets a check-in from Scheduled, which lists it for the owner level only, and Run now
# wakes it once. The app's old Check-ins address still opens the viewer's own.
source "$(dirname "$0")/lib.sh"
AGENT="Ops $RUN"
MODEL='{"instanceId":"avalonVerifyScript","model":"script"}'
created="$(kv as owner rpc avalon.lead.create "{\"name\":\"$AGENT\",\"domain\":\"ops-$RUN\",\"charter\":\"Keeps vendors and the office running.\",\"model\":$MODEL}")"
agent_id="$(node -e 'process.stdout.write(JSON.parse(process.argv[1]).agentId)' "$created")"
# The app's old address opens Settings on the check-ins that come to him.
kv as owner web open /settings/check-ins >/dev/null
kv as owner web wait "Your check-ins" >/dev/null || fail "the old Check-ins address didn't open his own check-ins"
kv as owner web open scheduled >/dev/null
kv as owner web wait "Add check-in" >/dev/null || fail "Scheduled doesn't offer the owner a new check-in"
kv as owner web click --name "Add check-in" >/dev/null
kv as owner web type --name Name "Round $RUN" >/dev/null
kv as owner web click --name Agent >/dev/null
kv as owner web click --name "$AGENT" --role option >/dev/null
kv as owner web click --name "Save check-in" >/dev/null
for person in owner meera; do
  kv as "$person" web open "scheduled?scope=everyone" >/dev/null
  kv as "$person" web wait "Round $RUN" >/dev/null || fail "$person's Scheduled doesn't list the check-in"
done
expect_in "$(kv as owner web snapshot)" "$AGENT" "the check-in doesn't name the new agent"
# A member's Scheduled is hers alone, even at the address of everyone's.
kv as zoya web open "scheduled?scope=everyone" >/dev/null
kv as zoya web wait "Scheduled" >/dev/null || fail "Zoya's Scheduled never opened"
sleep 3
member="$(kv as zoya web snapshot --full)"
expect_not_in "$member" "Add check-in" "Zoya's Scheduled offers a new check-in"
expect_not_in "$member" "Round $RUN" "Zoya's Scheduled lists the owner's check-in"
schedule="$(kv as owner rpc avalon.checkIns.list | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);process.stdout.write(r.checkIns.find(c=>c.title===process.argv[1])?.scheduleId??"")})' "Round $RUN")"
[[ -n "$schedule" ]] || fail "avalon.checkIns.list doesn't have the new check-in"
task="$(rows "select task_id from avalon_schedules where schedule_id = '$schedule'")"
# Let any work already queued on save settle before counting wakes separately from Run now.
for _ in $(seq 1 120); do
  pending="$(rows "select 1 from avalon_trigger_inbox where fire_id like 'ns:$task:%' and consumed_at is null
    union all select 1 from avalon_events where agent_id = '$agent_id' and state in ('queued', 'claimed')")"
  [[ -z "$pending" ]] && break
  sleep 0.5
done
[[ -z "$pending" ]] || fail "$AGENT still had a check-in queued a minute after it was saved"
woken() { rows "select count(*) from avalon_wakeups where agent_id = '$agent_id'"; }
before="$(woken)"
[[ "$before" == 0 ]] || fail "saving the check-in woke $AGENT $before time(s) before Run now"
kv as owner rpc avalon.checkIns.act "{\"scheduleId\":\"$schedule\",\"action\":\"run_now\"}" >/dev/null
# The wake-up Run now starts: the one that took the press's own slot.
tapped() { rows "select w.status from avalon_events e join avalon_wakeups w on w.wakeup_id = e.wakeup_id
  where e.agent_id = '$agent_id' and json_extract(e.json, '$.checkIn.slot') like '%:tap:%'"; }
for _ in $(seq 1 120); do
  [[ "$(tapped)" == completed ]] && break
  sleep 0.5
done
[[ "$(tapped)" == completed ]] || fail "Run now didn't complete a wake-up for $AGENT (last: $(tapped))"
[[ "$(woken)" == $((before + 1)) ]] || fail "Run now woke $AGENT $(($(woken) - before)) times, not once"
pass "$AGENT got a check-in from Scheduled, listed for Rhea and Meera only, and Run now woke it once"
