#!/usr/bin/env bash
# Cold start, every lifecycle script, then down whatever happened. Exits non-zero if any failed.
# Usage: run-all.sh [--instance <name>] [--queue <dir>] [script-name ...]
#        run-all.sh --list
# With --queue, several run-all.sh, each on its own instance, share the scripts in <dir>/todo
# (files named <order>-<script>): each takes the next one left, so they finish together.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(git -C "$HERE" rev-parse --show-toplevel)"
INSTANCE=default
QUEUE=
# told-once-quiet-hours goes first: a relay to someone who just wrote answers them and never waits.
# remove-and-bring-back runs before the clock moves days: a browser can't take an invite link
# once the moved clock is past the invite's week (see the skill's notes).
# own-mail-asked goes last: once an agent read someone's own mailbox, their relays wait for a tap.
ALL=(told-once-quiet-hours remove-and-bring-back github-events assign-member-sees
  private-task-hidden member-no-money send-card-once overdue-invoice-reminder
  checkin-new-agent lead-adds-milestone owner-money-forms private-client-unnamed
  character-and-undo character-after-mail my-instructions github-delegated-task work-change-five-people member-attaches-file agent-page
  project-people-loop hand-over-all member-sees-agent-name open-questions github-protect-branch
  member-messages-teammate member-own-task member-refused-client member-suggests-playbook quote-invoice-loop mail-becomes-record
  schedule-after-mail issue-and-payee-after-mail outside-mail-links-wait
  hours-two-zones relay-marked asker-is-giver teammate-reminder
  money-place-follows away-held teammate-request-routed retire-team-agent
  batch-all-or-nothing decision-found-again late-task-told quiet-teammate-left-be promise-kept
  task-chat-push-lands dismiss-all-mine edited-mail-reaches-agent mail-saved-on-notifications owner-devices
  question-in-own-words retry-agent-reply task-discuss secret-value-nowhere own-key-connection
  outside-mail-relay-card
  outside-mail-tool-marks phone-view-holds
  report-pdf-keeps role-card-parity subscriptions-one-card viewport-context-fence
  own-mail-asked)
if [[ "${1:-}" == "--list" ]]; then printf '%s\n' "${ALL[@]}"; exit 0; fi
if [[ "${1:-}" == "--instance" ]]; then INSTANCE=$2; shift 2; fi
if [[ "${1:-}" == "--queue" ]]; then QUEUE=$2; shift 2; fi
kv() { node "$ROOT/scripts/avalon-verify.ts" --instance "$INSTANCE" "$@"; }
SCRIPTS=("$@")
[[ ${#SCRIPTS[@]} -eq 0 ]] && SCRIPTS=("${ALL[@]}")
# Midday on everyone's clock before each script, by the instance's moved clock, so the hour it runs
# at holds nothing back; scripts about hours set their own zones.
midday() {
  local zone ids
  zone="$(AVALON_VERIFY_INSTANCE="$INSTANCE" bash -c 'source "$1/lib.sh"; zone_at 12' run-all "$HERE")" || exit 1
  ids="$(kv db "select person_id from avalon_people where removed_at is null" | tail -n +2)"
  for id in $ids; do
    kv as owner rpc avalon.people.updateProfile "{\"personId\":\"$id\",\"timeZone\":\"$zone\"}" >/dev/null
  done
  kv as owner rpc avalon.triggers.setTimeZone "{\"chosen\":true,\"timeZone\":\"$zone\"}" >/dev/null
}
# The next script: from the list, or the first file in the queue this run renames to itself.
next() {
  if [[ -z "$QUEUE" ]]; then
    ((index < ${#SCRIPTS[@]})) || return 1
    name="${SCRIPTS[index]}"
    index=$((index + 1))
    return 0
  fi
  local file
  for file in "$QUEUE"/todo/*; do
    [[ -e "$file" ]] || return 1
    mv "$file" "$QUEUE/taken/$INSTANCE-${file##*/}" 2>/dev/null || continue
    name="${file##*/}"
    name="${name#*-}"
    return 0
  done
  return 1
}
trap 'kv down >/dev/null' EXIT
started=$SECONDS
kv up --fresh || exit 1
[[ -n "$QUEUE" ]] && mkdir -p "$QUEUE/taken"
index=0
ran=0
failed=0
while next; do
  at=$SECONDS
  midday
  if AVALON_VERIFY_INSTANCE="$INSTANCE" bash "$HERE/$name.sh"; then result=passed; else
    result=failed
    failed=$((failed + 1))
  fi
  ran=$((ran + 1))
  echo "     $name $result in $((SECONDS - at))s"
done
echo "run-all: $((ran - failed))/$ran passed in $((SECONDS - started))s"
[[ $failed -eq 0 ]]
