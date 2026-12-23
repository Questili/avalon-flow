#!/usr/bin/env bash
# With the owner's GitHub connected, an engineering agent clones an invented repo in the owner's
# chat and hands the change to a T3 delegated task in its own worktree; T3's finish notice becomes
# exactly one reply in the owner's chat. The same request in Zoya's chat is refused and offered to
# the owner, and Chief of staff, not an engineering agent, has no coding tools even for the owner.
source "$(dirname "$0")/lib.sh"
VERIFY="$ROOT/.t3/avalon-verify/${AVALON_VERIFY_INSTANCE:-default}/verify"
FAKE="$VERIFY/github"
# Company clones never land in Avalon Flow's own folders (its home, ~/.t3, ~/.kin), so the repo
# and its clones live in a temporary folder of their own.
WORK="$(mktemp -d "${TMPDIR:-/tmp}/avalon-verify-github-$RUN.XXXXXX")"
mkdir -p "$VERIFY/turns"
trap 'kv as owner rpc avalon.github.disconnect "{}" >/dev/null 2>&1 || true; rm -rf "$WORK"' EXIT
q() { kv db "$1" | tail -n +2 | tail -1; }
# Only an engineering agent lists T3's coding tools: a plain name on a fresh instance, else a run suffix.
ENG="Engineering"
[[ "$(q "select count(*) from avalon_leads where name = 'Engineering'")" == 0 ]] || ENG="Engineering $RUN"
kv as owner rpc avalon.lead.create "{\"name\":\"$ENG\",\"domain\":\"engineering-$RUN\",\"charter\":\"Builds and ships Ambermill's site.\",\"model\":{\"instanceId\":\"avalonVerifyScript\",\"model\":\"script\"}}" >/dev/null ||
  fail "couldn't make $ENG"

# An invented repository as GitHub would hold it: a bare origin with one commit on main.
ORIGIN="$WORK/origin/ambermill-site.git"
git init -q --bare -b main "$ORIGIN"
git clone -q "$ORIGIN" "$WORK/seed" 2>/dev/null
(cd "$WORK/seed" && printf 'theme: light\n' >settings.txt && git add . &&
  git -c user.name=Seed -c user.email=seed@example.invalid commit -qm init && git push -q origin main)

STATUS="$(kv as owner rpc avalon.github.connect.start "{\"token\":\"ghp_good_invented_$RUN\"}")"
expect_in "$STATUS" "invented-owner" "GitHub did not connect as the owner: $STATUS"

PR="https://github.com/invented-owner/ambermill-site/pull/$(($(cat "$FAKE/state/prs" 2>/dev/null || echo 0) + 1))"
CHILD="child-$RUN"
# The delegated task, after a while as real work takes: a plain commit, pushed, and a PR. With no
# GitHub App set up the owner is the author.
node -e '
const [file, fake, pr] = process.argv.slice(1);
require("node:fs").writeFileSync(file, JSON.stringify({
  calls: [{ name: "sleep", arguments: { ms: 10000 } }, { name: "shell", arguments: { command: [
    "git checkout -qb dark-theme",
    "printf \"theme: dark\\n\" > settings.txt",
    "git -c user.name=invented-owner -c user.email=1+invented-owner@users.noreply.github.com commit -qam \"feat: dark theme setting\"",
    "git push -q origin dark-theme",
    `PATH="${fake}:$PATH" AVALON_FAKE_GH="${fake}/state" gh pr create --fill`,
  ].join(" && ") } }],
  reply: `Added the dark theme setting. ${pr}`,
}));' "$VERIFY/turns/$CHILD.json" "$FAKE" "$PR"
# T3's notice that it finished: read the task, then the one reply. A turn no person started
# posts only through avalon_send.
node -e '
const [file, pr] = process.argv.slice(1);
const text = `The dark theme is in ambermill-site: ${pr}`;
require("node:fs").writeFileSync(file, JSON.stringify({
  calls: [
    { name: "sleep", arguments: { ms: 3000 } },
    { name: "task_status", arguments: { taskId: "$task" } },
    { name: "avalon_send", arguments: { text, level: "now" } },
  ],
  reply: text,
}));' "$VERIFY/turns/notice.json" "$PR"
node -e '
const [file, origin, clone, child] = process.argv.slice(1);
require("node:fs").writeFileSync(file, JSON.stringify({
  calls: [
    { name: "orchestrator_capabilities" },
    { name: "t3_project_clone", arguments: { remoteUrl: origin, destinationPath: clone } },
    { name: "t3_project_create", arguments: { title: "ambermill-site", workspaceRoot: "$from:1:cwd" } },
    { name: "delegate_task", arguments: {
      task: `[kv:${child}] Add a dark theme setting to ambermill-site and open a PR.`,
      title: "Dark theme", isolation: "worktree", target: { projectId: "$from:2:id" } } },
  ],
  reply: "A task is adding the dark theme; you will hear when its PR is up.",
}));' "$WORK/owner.json" "$ORIGIN" "$WORK/clones/ambermill-site" "$CHILD"

# Chief of staff, not an engineering agent, can't clone even in the owner's chat.
node -e '
const [file, origin, clone] = process.argv.slice(1);
require("node:fs").writeFileSync(file, JSON.stringify({
  calls: [{ name: "t3_project_clone", arguments: { remoteUrl: origin, destinationPath: clone } }],
  reply: "That is for an engineering agent.",
}));' "$WORK/chief.json" "$ORIGIN" "$WORK/clones/chief-attempt"
OUT="$(kv tool chief --script "$WORK/chief.json")"
expect_not_in "$OUT" "t3_project_clone: ok" "Chief of staff cloned a repo: $OUT"
[[ ! -e "$WORK/clones/chief-attempt" ]] || fail "Chief of staff's turn cloned the repo"

OUT="$(kv tool "$ENG" --script "$WORK/owner.json")"
expect_in "$OUT" "t3_project_clone: ok" "the owner's turn couldn't clone: $OUT"
expect_in "$OUT" "delegate_task: ok" "the owner's turn couldn't start a delegated task: $OUT"

replies() { kv db "select count(*) from avalon_messages where author_kind = 'agent' and body like '%$PR%'" | tail -1; }
for _ in $(seq 1 90); do [[ "$(replies)" -ge 1 ]] && break; sleep 1; done
[[ "$(replies)" -ge 1 ]] || fail "no reply with $PR reached a chat after the task finished"
sleep 8 # a second reply would come from the same notice within seconds
[[ "$(replies)" -eq 1 ]] || fail "the finished task got $(replies) replies, not one"
kv as owner web open "chat:$ENG" >/dev/null
kv as owner web wait "$PR" >/dev/null || fail "the reply isn't in the owner's chat"
expect_not_in "$(kv as zoya web open "chat:$ENG" >/dev/null; kv as zoya web snapshot)" "$PR" \
  "the owner's reply showed in Zoya's chat"
STATUS_LINE="$(kv db "select json from avalon_events where tag = 'task.finished' order by received_at desc limit 1" | tail -1)"
expect_in "$STATUS_LINE" "\"chatId\"" "no task.finished event was recorded"
expect_in "$(cat "$VERIFY/turns/notice.result.json")" "$PR" "task_status didn't return the task's PR"

# The task ran in its own worktree: the clone stays on main, and the PR's branch is on the origin.
[[ "$(git -C "$WORK/clones/ambermill-site" branch --show-current)" == main ]] ||
  fail "the delegated task changed the clone instead of its own worktree"
AUTHOR="$(git --git-dir "$ORIGIN" log -1 --format='%an <%ae>' dark-theme)"
expect_in "$AUTHOR" "invented-owner <1+invented-owner@users.noreply.github.com>" \
  "the commit isn't the owner's: $AUTHOR"

# The same request in a member's chat: T3's tools aren't there, and the agent offers it to the owner.
ASKED="Zoya asked for a dark theme in ambermill-site. Shall I start it? (r$RUN)"
node -e '
const [file, origin, clone, text] = process.argv.slice(1);
require("node:fs").writeFileSync(file, JSON.stringify({
  calls: [
    { name: "t3_project_clone", arguments: { remoteUrl: origin, destinationPath: clone } },
    { name: "delegate_task", arguments: { task: "Add a dark theme setting to ambermill-site.", isolation: "worktree" } },
    { name: "avalon_relay", arguments: { to: "Rhea Kapoor", text } },
  ],
  reply: "I can’t start code work from this chat, so I’ve asked Rhea.",
}));' "$WORK/member.json" "$ORIGIN" "$WORK/clones/member-attempt" "$ASKED"
OUT="$(kv tool "$ENG" --script "$WORK/member.json" --say "Can we have a dark theme on the site?" --as-turn-of zoya)"
expect_in "$OUT" "t3_project_clone: refused" "a member's turn could clone: $OUT"
expect_in "$OUT" "delegate_task: refused" "a member's turn could start a delegated task: $OUT"
expect_in "$OUT" "avalon_relay: ok" "the member's request didn't reach the owner: $OUT"
[[ "$(q "select count(*) from avalon_messages where body like '%$ASKED%'")" == 1 ]] || fail "Zoya's request didn't reach Rhea exactly once"
[[ ! -e "$WORK/clones/member-attempt" ]] || fail "a member's turn cloned the repo"
pass "one reply with $PR in $ENG's chat with the owner after a delegated task in its own worktree; Chief of staff had no coding tools; Zoya's request was refused and offered to the owner"
