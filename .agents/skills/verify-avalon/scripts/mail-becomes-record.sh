#!/usr/bin/env bash
# The owner says mail from one sender becomes tasks, sees it done on nothing yet, and turns it on.
# That sender's next mail makes one task by itself, with its day read from the text, and opens from
# her Tasks page. A forged copy, another sender's mail and one with no day it can read make none:
# the first and last wait for her with the reason. A member can neither set this up nor see it, and
# paused, it makes nothing more.
source "$(dirname "$0")/lib.sh"
FROM="forms-$RUN@lumengrove.example"
DUE="$(day 5)"
SAID="$(node -e 'process.stdout.write(process.argv[1].split("-").reverse().join("/"))' "$DUE")"
STAMP="mx.microsoft.com 1; spf=pass (sender IP is 203.0.113.9) smtp.mailfrom=$FROM; dkim=pass (signature was verified) header.d=lumengrove.example;dmarc=pass action=none header.from=lumengrove.example;compauth=pass reason=100"
PLAN="{\"space\":\"tasks\",\"kind\":\"tasks\",\"address\":\"$FROM\",\"dateFormat\":\"dmy\",\"fields\":[{\"field\":\"what\",\"read\":{\"_tag\":\"from\",\"part\":\"subject\"}},{\"field\":\"due\",\"read\":{\"_tag\":\"from\",\"part\":\"text\",\"after\":\"Wanted by\",\"before\":\".\"}}]}"
deliver() { kv mail deliver --to hello@ambermill.example --from "$1" --subject "$2" --body "$3" ${4:+--auth "$4"} >/dev/null; }

turn_away="$(kv as zoya rpc avalon.engine.feedSave "{\"plan\":$PLAN}" 2>&1 || true)"
expect_in "$turn_away" "Only an owner" "Zoya could set up what mail becomes"
saved="$(kv as owner rpc avalon.engine.feedSave "{\"plan\":$PLAN}")"
feed="$(jq -er 'select(.state == "proposed") | .feedId' <<<"$saved")" || fail "the plan didn't save as a proposal: $saved"
turn() { kv as owner rpc avalon.engine.feedTurn "{\"feedId\":\"$feed\",\"to\":\"$1\",\"mark\":\"$(jq -r .mark <<<"$saved")\"}" | jq -e --arg to "$1" '.state == $to' >/dev/null || fail "the owner couldn't turn it $1"; }
turn on

deliver "Lumen forms <$FROM>" "Reprint the wall chart $RUN" "Wanted by $SAID. Thank you." "$STAMP"
deliver "Lumen forms <$FROM>" "Forged chart $RUN" "Wanted by $SAID. Thank you."
deliver "Someone <else-$RUN@lumengrove.example>" "Unasked chart $RUN" "Wanted by $SAID. Thank you."
deliver "Lumen forms <$FROM>" "Dayless chart $RUN" "Whenever suits you." "$STAMP"
items() { kv as owner rpc avalon.engine.feedItems "{\"feedId\":\"$feed\"}"; }
item() { items | jq -c --arg s "$1 $RUN" '.items[] | select(.subject == $s)'; }
settled() { items | jq -e '(.items | length) == 3 and all(.items[]; .state != "waiting")'; }
# The mailbox is read once a minute.
eventually --for 150 settled || fail "her sender's three mails never settled: $(items)"
task="$(item "Reprint the wall chart" | jq -er 'select(.state == "made") | .record.id? // .record')" ||
  fail "the real mail made no task: $(item "Reprint the wall chart")"
expect_in "$(item "Forged chart")" "couldn't confirm who sent it" "the forged mail isn't held with its reason"
jq -e '.state == "held" and (.why | length > 0)' >/dev/null <<<"$(item "Dayless chart")" ||
  fail "a mail with no day isn't held with a reason: $(item "Dayless chart")"

kv as owner web open engine/tasks >/dev/null
kv as owner web wait "Reprint the wall chart $RUN" >/dev/null || fail "the owner's Tasks doesn't show the task from the mail"
page="$(kv as owner web snapshot --full)"
for none in Forged Unasked Dayless; do expect_not_in "$page" "$none chart $RUN" "a mail that shouldn't have made a task"; done
[[ "$(record owner tasks "$task" | jq -r '.about.row.cells.due')" == "$DUE"* ]] || fail "$task's day isn't the mail's"
[[ "$(found_by owner "$RUN" | jq '[.hits[] | select(.kind == "tasks")] | length')" == 1 ]] || fail "the mails made more than one task"
cant_open zoya tasks "$task"
expect_in "$(kv as zoya rpc avalon.engine.feedItems "{\"feedId\":\"$feed\"}" 2>&1 || true)" "Only an owner" "Zoya reads the mail behind it"

turn paused
deliver "Lumen forms <$FROM>" "Late chart $RUN" "Wanted by $SAID. Thank you." "$STAMP"
arrived() { [[ "$(rows "select count(*) from avalon_arrivals where from_address = '$FROM'")" == 4 ]]; }
eventually --for 150 arrived || fail "the last mail never arrived, so nothing was proved about a pause"
sleep 5
expect_not_in "$(found_by owner "Late chart $RUN")" "tasks:" "paused, a mail still made a task"
pass "one real mail made $task, due $DUE; a forged one and one with no day wait with the reason, another sender's made nothing, and nothing was made once it was paused"
