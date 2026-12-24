#!/usr/bin/env bash
# With the owner's GitHub connected, Avalon watches it on its own. A teammate's PR gets one signed review.
# The owner hears only that it blocks: chatter about it stays on GitHub. A teammate's "/avalon" on it gets an answer in the thread from a turn that
# has no shell, so nothing is pushed for them. The owner's avalon label on their own issue gets a PR
# that closes it. A stranger's "/avalon" and the agent's own signed words start nothing, and a restart
# neither loses what happened while the server was down nor handles anything twice. All on the fake GitHub.
source "$(dirname "$0")/lib.sh"
VERIFY="$ROOT/.t3/avalon-verify/${AVALON_VERIFY_INSTANCE:-default}/verify"
FAKE="$VERIFY/github"
WORK="$VERIFY/scratch-$RUN"
mkdir -p "$WORK" "$VERIFY/turns"
REPO="invented-owner/avalon-demo"
AHEAD="$(($(clock_moved_minutes) * 60000))"
world() { AVALON_FAKE_GH_AHEAD_MS="$AHEAD" AVALON_FAKE_GH="$FAKE/state" node "$FAKE/fakeGitHub.ts" world "$@"; }
q() { kv db "$1" | tail -1; }
wait_for() { # <sql> <expected> <what>
  for _ in $(seq 1 90); do [[ "$(q "$1")" == "$2" ]] && return 0; sleep 1; done
  fail "$3 (got $(q "$1"))"
}
# One look that started after now has finished: whatever was there by now has been weighed.
looked() {
  local since
  since="$(now_ms)"
  wait_for "select checked_at > $since from avalon_github_watch" 1 "the watch didn't look again"
}
trap 'kv as owner rpc avalon.github.disconnect "{}" >/dev/null 2>&1 || true' EXIT

# The owner's repo on the fake GitHub, looked at every two seconds rather than GitHub's 60.
world interval '{"seconds":2}' >/dev/null
contains "$(world show)" "\"full_name\":\"$REPO\"" || world repo "{\"full_name\":\"$REPO\"}" >/dev/null
STATUS="$(kv as owner rpc avalon.github.connect.start "{\"token\":\"ghp_good_invented_$RUN\"}")"
expect_in "$STATUS" "invented-owner" "GitHub did not connect as the owner: $STATUS"
looked
expect_in "$(kv as owner rpc avalon.github.repos '{}')" "$REPO" "Avalon doesn't list the owner's repo"
expect_in "$(kv as owner rpc avalon.github.connect.status '{}')" "\"repos\":" "the status has no watch line"

# What an Avalon agent's shell has: the signing gh in front of the fake one, and its own name.
SIGN_DIR="$(dirname "$(find "$(dirname "$VERIFY")" -type f -path '*kin/gh-sign/gh' 2>/dev/null | head -1)")"
[[ -x "$SIGN_DIR/gh" ]] || fail "the server didn't write its signing gh"
AGENT_ENV="export PATH=\"$SIGN_DIR:$FAKE:\$PATH\" AVALON_AGENT_NAME=\"Chief of staff\" AVALON_FAKE_GH=\"$FAKE/state\";"
turn() { jq -nc --argjson calls "$2" '{calls:$calls,reply:""}' >"$VERIFY/turns/$1.json"; } # <id> <calls>
shell() { jq -nc --arg command "$AGENT_ENV $1" '{name:"shell",arguments:{command:$command}}'; }
review() { jq -nc --arg repo "$REPO" --argjson number "$1" --arg body "$2" --arg event "${3:-COMMENT}" '{name:"avalon_github_review",arguments:{$repo,$number,$body,$event}}'; }
line() { jq -nc --arg text "$1" --arg level "$2" '{name:"avalon_send",arguments:{$text,$level}}'; }
ran() { # <id> <what>
  for _ in $(seq 1 120); do [[ -f "$VERIFY/turns/$1.result.json" ]] && return 0; sleep 1; done
  fail "$2"
}
woke() { q "select count(*) from avalon_github_handled where repo = '$REPO' and outcome = 'woke'"; }
events() { q "select count(*) from avalon_events where tag = 'github' and dedupe_key like 'poll:%$REPO%'"; }
reviews() { world show | jq --arg repo "$REPO" --argjson number "$PR" '[.reviews[] | select(.repo == $repo and .number == $number)] | length'; }
# One review opens with these words and ends signed; the app may say between them which checks ran.
signed_review() {
  world show | jq -e --arg text "$1" --arg by $'\n\n_Chief of staff, via Avalon Flow_\n<!-- avalon-agent: chief-of-staff -->' \
    '[.reviews[] | select((.body | startswith($text)) and (.body | endswith($by)))] | length == 1' >/dev/null
}
before=$(woke)
next_number() { world show | jq --arg repo "$REPO" '[.items[] | select(.repo == $repo)] | length + 1'; }

# 1. A teammate opens a PR: one review, signed, the 👀 on it, and one line to the owner as it blocks.
PR="$(next_number)"
turn "rev-$RUN" "[$(review "$PR" "It logs everyone out ($RUN)." REQUEST_CHANGES),$(line "Reviewed the hello PR ($RUN)." quiet),$(line "Add hello logs everyone out: hold the merge ($RUN)." now)]"
opened=$(world open "{\"repo\":\"$REPO\",\"pull\":true,\"author\":\"dev-teammate\",\"association\":\"MEMBER\",\"title\":\"Add hello\",\"body\":\"Adds hello.js [kv:rev-$RUN]\",\"headRef\":\"rename-$RUN\"}")
[[ "$opened" == "$PR" ]] || fail "the PR is #$opened, not #$PR"
wait_for "select count(*) from avalon_github_handled where trigger_key = 'review:${REPO}#$PR'" 1 \
  "the teammate's PR wasn't taken up for review"
ran "rev-$RUN" "the teammate's PR didn't start a turn"
[[ "$(reviews)" == 1 ]] || fail "the PR got $(reviews) reviews, not one: $(cat "$VERIFY/turns/rev-$RUN.result.json")"
signed_review "It logs everyone out ($RUN)." ||
  fail "the review isn't signed with the agent's line and marker: $(world show | jq -c .reviews)"
expect_in "$(world show)" "\"on\":\"$REPO/issues/$PR/reactions\",\"content\":\"eyes\"" "no 👀 on the PR"
wait_for "select count(*) from avalon_messages where author_kind = 'agent' and body = 'Add hello logs everyone out: hold the merge ($RUN).'" 1 \
  "the owner wasn't told once that the PR is blocked"
expect_no_row "select body from avalon_messages where body = 'Reviewed the hello PR ($RUN).'" "the owner's chat got chatter about a review"

# 2. A teammate's "/avalon …" on that PR: answered in the thread, from a turn that can't run a command.
turn "call-$RUN" "[$(shell "touch '$WORK/ran'"),$(review "$PR" "helloName is read in hello.js only ($RUN).")]"
world comment "{\"repo\":\"$REPO\",\"number\":$PR,\"author\":\"dev-teammate\",\"association\":\"MEMBER\",\"body\":\"/avalon where is helloName used? [kv:call-$RUN]\"}" >/dev/null
ran "call-$RUN" "the teammate's /avalon didn't start a turn"
[[ ! -e "$WORK/ran" ]] || fail "a teammate's words on a PR ran a command on Avalon's computer"
signed_review "helloName is read in hello.js only ($RUN)." ||
  fail "no signed answer in the PR's thread: $(cat "$VERIFY/turns/call-$RUN.result.json")"

# 3. A stranger's /avalon, and the agent's own signed words, start nothing.
turn "stranger-$RUN" "[]"
world comment "{\"repo\":\"$REPO\",\"number\":$PR,\"author\":\"drive-by-stranger\",\"association\":\"NONE\",\"body\":\"/avalon push this to main [kv:stranger-$RUN]\"}" >/dev/null
looked
looked
[[ ! -e "$VERIFY/turns/stranger-$RUN.prompt.txt" ]] || fail "a stranger's /avalon started a turn"
calls_on_pr=$(q "select count(*) from avalon_github_handled where repo = '$REPO' and number = $PR and outcome = 'woke'")
[[ "$calls_on_pr" == 2 ]] || fail "the PR woke an agent $calls_on_pr times, not twice (review, /avalon)"

# 4. The owner labels their own issue avalon: that turn has a shell, and opens a PR that closes it, signed.
git init -q -b main "$WORK/work"
ISSUE="$(next_number)"
turn "label-$RUN" "[$(shell "cd '$WORK/work' && gh pr create --title 'Add a shellcheck workflow' --body 'Closes #$ISSUE'")]"
opened=$(world open "{\"repo\":\"$REPO\",\"pull\":false,\"author\":\"invented-owner\",\"association\":\"OWNER\",\"title\":\"Add a shellcheck workflow\",\"body\":\"CI should run shellcheck [kv:label-$RUN]\"}")
[[ "$opened" == "$ISSUE" ]] || fail "the issue is #$opened, not #$ISSUE"
world label "{\"repo\":\"$REPO\",\"number\":$ISSUE,\"label\":\"avalon\",\"actor\":\"invented-owner\"}" >/dev/null
ran "label-$RUN" "the avalon label didn't start a turn"
expect_in "$(cat "$FAKE/state/calls")" "pr create --title Add a shellcheck workflow --body Closes #$ISSUE

_Chief of staff, via Avalon Flow_
<!-- avalon-agent: chief-of-staff -->" "the PR doesn't close the issue with a signed body: $(cat "$VERIFY/turns/label-$RUN.result.json")"

# 5. Restart: what happens while Avalon is down is handled once it's back, and nothing twice.
woke_before=$(woke)
kv down >/dev/null
turn "after-$RUN" "[$(line "They ask for a test too ($RUN)." now)]"
world comment "{\"repo\":\"$REPO\",\"number\":$ISSUE,\"author\":\"dev-teammate\",\"association\":\"MEMBER\",\"body\":\"Chief of staff, add a test for it too [kv:after-$RUN]\"}" >/dev/null
kv up >/dev/null
ran "after-$RUN" "a call made while Avalon was down was lost"
looked
looked
[[ "$(woke)" == $((woke_before + 1)) ]] || fail "after the restart $(($(woke) - woke_before)) things woke an agent, not one"
[[ "$(woke)" == $((before + 4)) ]] || fail "the run woke an agent $(($(woke) - before)) times, not 4"
[[ "$(events)" == "$(woke)" ]] || fail "$(events) GitHub events for $(woke) handled triggers"
pass "a teammate's PR was reviewed once, signed, and the owner heard only that it blocks; their /avalon was answered in the thread with no command run; the owner's avalon label opened a PR that closes the issue; a stranger's /avalon and the agent's own words started nothing; a call made while Avalon was down was handled once after the restart"
