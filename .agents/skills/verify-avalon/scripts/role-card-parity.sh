#!/usr/bin/env bash
# Owner Rhea sets these in a group. Meera is co-owner, Dev leads P-1 and Zoya is a member.
source "$(dirname "$0")/lib.sh"
cd "$ROOT" || exit
people="$(kv people)"
id() { awk -F '\t' -v who="$1" '$1 == who {print $3}' <<<"$people"; }
chief="$(id chief)"
dev="$(id dev)"
zoya="$(id zoya)"
meera="$(id meera)"
[[ -n "$chief" && -n "$dev" && -n "$zoya" && -n "$meera" ]] || fail "missing lifecycle seed"
group="$(kv as owner rpc avalon.groups.create "{\"title\":\"Review $RUN\",\"agentIds\":[\"$chief\"],\"personIds\":[\"$dev\",\"$zoya\",\"$meera\"],\"leadAgentId\":\"$chief\"}" | jq -er .chatId)"
kv as owner web open "$group" >/dev/null
tool() {
  local result
  result="$(kv tool chief "$1" "$2" --chat "$group" --as-turn-of owner --say "$3" --reply "Set.")"
  expect_in "$result" "$1: ok" "$1 in the shared chat: $result"
}
# A group's avalon_defer posts an Undo card immediately. One is undone and one comes due.
defer() {
  local due
  due="$(node -e 'console.log(new Date(Number(process.argv[1])+Number(process.argv[2])*1000).toISOString().replace("Z","+00:00"))' "$(now_ms)" "$2")"
  tool avalon_defer "{\"itemId\":\"def-$1-$RUN\",\"chatId\":\"$group\",\"what\":\"Review $1 $RUN\",\"due\":\"$due\",\"onDue\":\"remind\"}" "Remind this chat to review $1 in $2 seconds"
}
defer later 3600
tool avalon_schedule "{\"itemId\":\"sch-$RUN\",\"chatId\":\"$group\",\"title\":\"Weekly review $RUN\",\"what\":\"List our open tasks\",\"at\":\"09:00\",\"days\":[1]}" "List our open tasks here every Monday at nine"

history() { kv as "$1" rpc avalon.chat.history "{\"chatId\":\"$group\",\"beforeSeq\":999999999,\"limit\":50}"; }
# Use the real shared presentation with what each viewer received. owner_check is reserved
# to the host's private routine, not postable by an agent. Replay its wire states here;
# never insert a widget into the rig's DB or grant a teammate access to an owner's chat.
check_views() {
  local who page screen label
  local labels=("Pause this scheduled task" "Undo this")
  if [[ "$1" == due ]]; then labels=("Mark this reminder done"); fi
  for who in owner meera dev zoya; do
    kv as "$who" web open "$group" >/dev/null
    if [[ "$1" == set ]]; then
      kv as "$who" web wait "Weekly review $RUN" >/dev/null
      kv as "$who" web wait "Review later $RUN" >/dev/null
    else
      kv as "$who" web wait "Review due $RUN" >/dev/null
    fi
    screen="$(keep "$who-$1.txt" kv as "$who" web snapshot --full)"
    for label in "${labels[@]}"; do
      if [[ "$who" == owner || "$who" == meera ]]; then
        expect_in "$screen" "button \"$label\"" "$who missing $label"
      else
        expect_not_in "$screen" "button \"$label\"" "$who offered $label"
      fi
    done
    page="$(keep "$who-$1.json" history "$who")"
    node --input-type=module - "$who" "$(id "$who")" "$RUN" "$1" "$page" <<'JS'
import assert from "node:assert/strict";
import "./packages/shared/src/testing/i18n.ts";
import { avalonCardView } from "./packages/client-runtime/src/avalon/avalonCardPresentation.ts";
const [who, viewer, run, phase, raw] = process.argv.slice(2);
const owner = who === "owner" || who === "meera";
const {widgets} = JSON.parse(raw);
const view = widget => avalonCardView(widget, "verify", () => true, null, owner, undefined, viewer);
function check(type, item, button) {
  const widget = widgets.find(w => w.type === type && w.state.itemId === item);
  assert.ok(widget?.state.askedBy, who + " missing shared " + type);
  const shown = view(widget);
  assert.equal(shown.kind, "deferral");
  const ids = shown.deferral.actions.map(a => a.id);
  if (owner) assert.ok(ids.includes(button), who + " missing " + button);
  else assert.deepEqual(ids, [], who + " offered an unauthorized " + type + " action");
  return widget;
}
if (phase === "due") {
  check("reminder", "def-due-" + run, "done");
} else {
  check("scheduled_task", "sch-" + run, "pause");
  const base = check("deferral", "def-later-" + run, "undo");
  const item = {itemId:base.state.itemId, title:"Review", reason:"past_review", path:"notes/review.md"};
  for (const state of ["open", "handled", "closed"]) {
    const card = view({...base, type:"owner_check", closedAt:state === "closed" ? base.updatedAt : null,
      state:{items:[state === "handled" ? {...item, handled:"keep"} : item]}});
    assert.equal(card.kind, "owner_check");
    assert.equal(card.ownerCheck.closed, state !== "open");
    assert.equal(card.ownerCheck.canAct, owner && state === "open", who + " " + state);
  }
}
JS
  done
}

tap() {
  local who="$1" widget="$2" action="$3" input
  input="$(jq -c --arg action "$action" --arg request "$who-$action-$RUN" '
    {widgetId, revision, actionId:$action, value:.state.itemId, clientActionId:$request}' <<<"$widget")"
  kv as "$who" rpc avalon.widgets.act "$input"
}
exercise() {
  local widget who result
  widget="$(history owner | jq -ce --arg t "$1" --arg id "$2" '.widgets[] | select(.type == $t and .state.itemId == $id)')"
  for who in dev zoya; do
    if result="$(tap "$who" "$widget" "$3" 2>&1)"; then fail "$who could $3 $1"; fi
    expect_in "$result" "not_allowed" "unexpected $who $1 refusal: $result"
  done
  tap "$4" "$widget" "$3" >/dev/null
  expect_row "select 1 from avalon_widgets where widget_id = '$(jq -r .widgetId <<<"$widget")' and revision > $(jq -r .revision <<<"$widget")" "$4's $3 did not change $1"
}

check_views set
exercise scheduled_task "sch-$RUN" pause meera
exercise deferral "def-later-$RUN" undo owner
defer due 60

# Let the actual due clock run during the contact checks. Restore Dev's Clients access on exit.
had="$(rows "select sees_clients from avalon_people where person_id = '$dev'")"
[[ "$had" == 0 || "$had" == 1 ]] || fail "unknown Clients access for Dev"
clients() { kv as owner rpc avalon.people.setPlaces "{\"personId\":\"$dev\",\"clients\":$1}" >/dev/null; }
if [[ "$had" == 0 ]]; then
  trap 'clients false' EXIT
  clients true
fi
log_touch() {
  kv as "$1" rpc avalon.work.logTouch "{\"party\":\"C-1\",\"kind\":\"call\",\"note\":\"$1 $RUN\",\"clientRequestId\":\"contact-$1-$RUN\"}" | jq -er .id
}
owner_touch="$(log_touch owner)"
dev_touch="$(log_touch dev)"
zoya_touch="$(log_touch zoya)"
for who in owner meera dev zoya; do
  keep "$who-party.json" kv as "$who" rpc avalon.work.party '{"key":"C-1"}' |
    jq -e --arg who "$who" --arg o "$owner_touch" --arg d "$dev_touch" --arg z "$zoya_touch" '
      def can($id): [.touches[] | select(.id == $id and .logged) | .removable];
      ($who == "owner" or $who == "meera") as $all |
      can($o) == [$all] and can($d) == [$all or $who == "dev"] and can($z) == [$all or $who == "zoya"]' >/dev/null ||
    fail "$who received missing or incorrect removable flags"
done
remove() { kv as "$1" rpc avalon.work.removeTouch "{\"touchId\":\"$2\"}"; }
for who in dev zoya; do
  if result="$(remove "$who" "$owner_touch" 2>&1)"; then fail "$who removed the owner's contact"; fi
  expect_in "$result" "not_allowed" "unexpected $who contact refusal: $result"
done
remove dev "$dev_touch" | jq -e .removed >/dev/null
remove zoya "$zoya_touch" | jq -e .removed >/dev/null
remove meera "$owner_touch" | jq -e .removed >/dev/null

kv as owner web wait "Snooze 10 min" --timeout 120 >/dev/null || fail "shared reminder never came due"
check_views due
exercise reminder "def-due-$RUN" "done" meera
pass "four viewers: shared schedule, deferral and reminder taps, owner-check presentation, and client contact removals"
