#!/usr/bin/env bash
# Zoya asks Chief of staff, in her own chat, to make two tasks for herself: record_create on her
# turn makes both, hers, and her Tasks lists them.
source "$(dirname "$0")/lib.sh"
q() { kv db "$1" | tail -n +2 | tail -1; }
ZOYA="$(q "select person_id from avalon_people where display_name = 'Zoya Sheikh'")"
ONE="Proof t$RUN: send the Calder proposal"
TWO="Proof t$RUN: update the price sheet"
NOW_MS="$(now_ms)"
DUE="$(node -e 'process.stdout.write(new Date(+process.argv[1]+3*864e5).toISOString().slice(0,10))' "$NOW_MS")"
input="{\"records\":[{\"title\":\"$ONE\",\"owner\":\"me\",\"due\":\"$DUE\"},{\"title\":\"$TWO\",\"owner\":\"me\"}]}"
made="$(kv tool chief record_create "$input" --as-turn-of zoya --raw \
  --say "Make me two tasks: send the Calder proposal by Friday, and update the price sheet" 2>&1)"
keep member-own-task.txt printf '%s\n' "$made"
[[ "$(grep -o 'W-[0-9]*' <<<"$made" | sort -u | wc -l | tr -d ' ')" == 2 ]] ||
  fail "Zoya's own turn couldn't make her two tasks: $made"
expect_row "select 1 from avalon_records where title = '$ONE' and owner_kind = 'person' and owner_id = '$ZOYA'" \
  "the first task isn't Zoya's"
expect_row "select 1 from avalon_records where title = '$TWO' and owner_kind = 'person' and owner_id = '$ZOYA'" \
  "the second task isn't Zoya's"
listed="$(kv as zoya rpc avalon.work.list '{}' 2>&1)"
expect_in "$listed" "$ONE" "Zoya's Tasks doesn't list her new task"
pass "Zoya made her own two tasks in her own chat"
