#!/usr/bin/env bash
# Updates the Avalon server from source. Run as the avalon user on the Avalon host:
#
#   ~/t3code/ops/avalon/host/update.sh <commit>      # the commit the release check passed
#   ~/t3code/ops/avalon/host/update.sh --tip         # origin/main's tip, unchecked
#   ~/t3code/ops/avalon/host/update.sh --sync-tools  # refresh /var/lib/avalon-agent/tools after CLI upgrades
#
# The one update that moves a company's lists into Spaces takes two runs, and a third undoes it. Builds
# after LAST_TO_MOVE, below, can't do it any more, so a host that still has such lists goes there first:
#
#   ~/t3code/ops/avalon/host/update.sh <commit> --rehearse       # builds it and tries the move on a copy; the server stays up
#   ~/t3code/ops/avalon/host/update.sh <commit> --agreed <code>  # updates and moves, with the code the rehearsal printed
#   ~/t3code/ops/avalon/host/update.sh --undo-move               # the lists and the build from before the move
#
# Each can be run again after it was cut off, and goes on from there.
#
# Fetches the release branch into the clone, builds the commit in its own worktree (~/avalon-builds/<sha>): install,
# the server's Avalon contract tests, Avalon's name on the web app, build, and a check that the web
# app the build serves is named Avalon with Avalon's icons. Only when all of that passes does it stop
# the server, back up its database, point ~/avalon-current at the new build and start it. The
# running build is never touched. If the new build isn't healthy (up, answering, migrated), it
# goes back to the previous build, and to the backup when the new build had migrated the database.
# Keeps the 3 newest builds and the 10 newest update backups, or 3 while the nightly backup is good
# and recent. Refuses, before stopping anything, when a disk lacks room for what it writes. Also
# does the first install.
#
# Sourcing this file defines its functions and runs nothing (scripts/avalon-update.test.ts).

KEEP_BUILDS=3
KEEP_BACKUPS=10
# While the nightly backup is good and recent, it covers older databases than these.
KEEP_BACKUPS_BACKED_UP=3
ENV_FILE="$HOME/.config/avalon/avalon-server.env"
UNIT_DIR="$HOME/.config/systemd/user"
CURRENT="$HOME/avalon-current"
BUILDS="$HOME/avalon-builds"
DB="$HOME/.t3/userdata/statev2.sqlite"
BACKUP_DIR="${AVALON_UPDATE_BACKUPS:-$HOME/avalon-update-backups}"
SERVICE_ENV="$HOME/.t3/service.env"
STATE_LOCK="$HOME/.t3/.avalon-state.lock"
# Where root's clone has the script for a host from before the rename.
ADOPT=/root/avalon-ops/ops/avalon/host/adopt-kin-host.sh
# The last commit whose build can move a company's lists into Spaces.
LAST_TO_MOVE=4ab366132c94d6700038e6c1675e168ea997101e
# What `avalon movein --apply` is given, when this update moves the lists too.
MOVE=()
AGENT_TOOLS_DIR="${AVALON_AGENT_TOOLS_DIR:-/var/lib/avalon-agent/tools}"
FENCE_MARKER=/etc/avalon-agent/version
AGENT_OPT_DIR="${AVALON_AGENT_OPT_DIR:-/opt/avalon-agent}"
# Written by backup.sh after each nightly run.
BACKUP_STATUS="$HOME/.t3/userdata/avalon-backup-status.json"
# Free space kept on each disk beyond what the update writes there.
SPACE_HEADROOM=$((1024 * 1024 * 1024))
# Seconds to wait for a new build to answer and finish its migrations.
ANSWER_TIMEOUT=90
# Seconds to wait for agents' turns and the nightly dream to end before stopping the server. Past
# it the server stops anyway: a stopped turn lands what it staged in memory, and its unanswered
# messages are answered after the restart.
TURN_WAIT=120
BACKUP=""
SELF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"
SELF_SUM="$(cksum <"$SELF")"

say() { echo "update.sh: $*" >&2; }

# This shell read the script before the merge, so a change to it would wait for the update after
# this one. Run the merged script instead, once.
hand_over() {
  local merged="$REPO/ops/avalon/host/update.sh"
  if [ -n "${AVALON_UPDATE_HANDED_OVER:-}" ] || [ "$(cksum <"$merged")" = "$SELF_SUM" ]; then return 0; fi
  say "the update script changed; running the new one."
  AVALON_UPDATE_HANDED_OVER=1 exec bash "$merged" "$@"
}

fetch_deploy_ref() {
  local ref=refs/remotes/origin/main
  git -C "$REPO" fetch -q origin "+refs/heads/main:$ref" || return
  git -C "$REPO" cat-file -e "$ref:ops/avalon/host/update.sh" 2>/dev/null || {
    say "origin/main does not contain the Avalon Flow updater; refusing to deploy from that branch."
    return 1
  }
  echo "$ref"
}

# fast_forward <commit> [another git command for it]: brings the clone to it, or leaves a clone that is
# ahead alone. A run cut off here leaves half the new files, which git then takes for somebody's changes;
# the note says they are ours.
fast_forward() {
  local note to="$1"
  shift
  [ $# -gt 0 ] || set -- merge -q --ff-only
  note="$(git -C "$REPO" rev-parse --absolute-git-dir)/avalon-update-merging"
  if [ -e "$note" ]; then
    rm -f "$(dirname "$note")/index.lock"
    git -C "$REPO" reset -q --hard || { say "couldn't finish the last run's update of $REPO; is its disk full? Nothing else changed."; return 1; }
  elif [ -z "$(git -C "$REPO" status --porcelain --untracked-files=no)" ]; then
    : >"$note" || return 1
  fi
  if ! git -C "$REPO" "$@" "$to"; then
    if [ -e "$note" ]; then
      say "couldn't bring $REPO to $to. Nothing else changed. Put right what git says above, then run this again."
    else
      say "$REPO has changes that aren't from a release. Nothing changed. Put them away with: git -C $REPO stash. Then run this again."
    fi
    return 1
  fi
  rm -f "$note"
}

# The commit to deploy. Never the tip by default: a merge after the release check would ship unchecked.
deploy_target() {
  local tip sha
  tip="$(git -C "$REPO" rev-parse --verify "$DEPLOY_REF^{commit}")" || return 1
  case "${1:-}" in
    "")
      say "name the commit the release check passed: update.sh <commit>. ${DEPLOY_REF#refs/remotes/} is at ${tip:0:12}; update.sh --tip deploys it unchecked."
      return 1
      ;;
    --tip)
      echo "$tip"
      return 0
      ;;
  esac
  sha="$(git -C "$REPO" rev-parse --verify --quiet "$1^{commit}")" || {
    say "$1 is not a commit in $REPO, even after fetching ${DEPLOY_REF#refs/remotes/}."
    return 1
  }
  [ "$sha" = "$tip" ] || say "${DEPLOY_REF#refs/remotes/} has moved on to ${tip:0:12}; deploying ${sha:0:12}, the commit you named."
  echo "$sha"
}

# `sudo -iu avalon` starts no user session, so point systemctl at avalon's user manager.
user_bus() {
  export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
  export DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-unix:path=$XDG_RUNTIME_DIR/bus}"
}
# What a stopped server's message tells the owner to run, from any avalon shell.
STATUS="XDG_RUNTIME_DIR=/run/user/$(id -u) systemctl --user status avalon-server"

# Highest migration id in a build's source: the T3 ones (NNN_Name.ts) and Avalon's (KNNN_Name.ts), which
# a build from before the rename has under kin.
build_heads() {
  local t3 avalon
  t3="$(ls "$1/apps/server/src/persistence/Migrations" | sed -n 's/^0*\([0-9][0-9]*\)_.*\.ts$/\1/p' | sort -n | tail -n1)"
  avalon="$(ls "$1"/apps/server/src/{avalon,kin}/persistence/migrations 2>/dev/null | sed -n 's/^K0*\([0-9][0-9]*\)_.*\.ts$/\1/p' | sort -n | tail -n1)"
  echo "${t3:-0} ${avalon:-0}"
}

# avalon_rows <database> <sql>: reads Avalon's tables. At the update that converts a host from
# before the rename, and after going back from it, they are still kin_*.
avalon_rows() {
  sqlite3 -readonly "$1" "$2" 2>/dev/null || sqlite3 -readonly "$1" "${2//avalon_/kin_}" 2>/dev/null
}

# The same two heads as the database records them; 0 for a table that isn't there yet.
db_heads() {
  local t3 avalon
  [ -f "$DB" ] || { echo "0 0"; return; }
  t3="$(sqlite3 -readonly "$DB" 'SELECT coalesce(max(migration_id), 0) FROM effect_sql_migrations;' 2>/dev/null || echo 0)"
  avalon="$(avalon_rows "$DB" 'SELECT coalesce(max(migration_id), 0) FROM avalon_sql_migrations;' || echo 0)"
  echo "${t3:-0} ${avalon:-0}"
}

# The heads, and whether Avalon's tables still have their names from before the rename: the first
# renamed build renames them without adding a migration.
db_state() {
  echo "$(db_heads) $(sqlite3 -readonly "$DB" "SELECT count(*) FROM sqlite_schema WHERE name = 'kin_sql_migrations';" 2>/dev/null || true)"
}

# How many agent turns (wake-ups) and dreams the database shows running; 0 before Avalon's tables exist.
running_work() {
  local n=""
  if [ -f "$DB" ]; then
    n="$(avalon_rows "$DB" "SELECT (SELECT count(*) FROM avalon_wakeups WHERE status = 'running') + (SELECT count(*) FROM avalon_dream_runs WHERE status = 'running');")" || n=""
  fi
  echo "${n:-0}"
}

# Waits up to TURN_WAIT seconds for running agent turns and dreams to end, saying what it waits for.
# What the database shows running while no server is, was cut off and won't end.
wait_for_turns() {
  local running waited=0
  systemctl --user --quiet is-active avalon-server || systemctl --user --quiet is-active kin-server || return 0
  running="$(running_work)"
  [ "$running" -gt 0 ] || return 0
  say "waiting for $running running agent turn(s) or dream to finish before stopping the server (up to ${TURN_WAIT}s)."
  until [ "$running" -eq 0 ]; do
    if [ "$waited" -ge "$TURN_WAIT" ]; then
      say "$running still running after ${TURN_WAIT}s; stopping the server anyway. What they staged in memory lands as it stops."
      return 0
    fi
    sleep 5
    waited=$((waited + 5))
    running="$(running_work)"
  done
  say "no agent turn or dream is running now (waited ${waited}s)."
}

# Files beside the database that a new build may rewrite as it starts.
SETTINGS_FILES=(settings.json keybindings.json)

# keep_settings <folder>: a private copy of them, in place of any that was there.
keep_settings() {
  local file
  rm -rf "$1"
  (umask 077 && mkdir -p "$1") || return 1
  for file in "${SETTINGS_FILES[@]}"; do
    [ ! -f "$(dirname "$DB")/$file" ] || cp -p "$(dirname "$DB")/$file" "$1/" ||
      { say "couldn't back up $file."; return 1; }
  done
}

# put_settings_back <folder>: each is copied beside its place first, so a full disk damages none.
put_settings_back() {
  local file at ok=0
  for file in "${SETTINGS_FILES[@]}"; do
    [ -f "$1/$file" ] || continue
    at="$(dirname "$DB")/$file"
    { cp -p "$1/$file" "$at.restoring" && mv -f "$at.restoring" "$at"; } || ok=1
  done
  return "$ok"
}

# A consistent copy of the database and the settings before the new build migrates them. Sets BACKUP.
backup_db() {
  BACKUP=""
  keep_settings "$BACKUP_DIR/.settings" || return 1
  [ -f "$DB" ] || return 0
  local stamp
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  mkdir -p "$BACKUP_DIR"
  BACKUP="$BACKUP_DIR/statev2-$stamp-${1:0:12}.sqlite"
  (umask 077 && sqlite3 -readonly "$DB" ".backup '$BACKUP'") || { say "couldn't back up $DB to $BACKUP."; return 1; }
  [ "$(sqlite3 -readonly "$BACKUP" 'PRAGMA quick_check;')" = ok ] || { say "the backup $BACKUP failed its integrity check."; return 1; }
  say "backed up the database to $BACKUP."
}

# Where the company's old lists are: `waiting` for the move, `moved`, `none` when there never were any,
# or `unreadable`, which must never pass for none.
lists() {
  local has some
  [ -f "$DB" ] || { echo none; return; }
  has=" $(sqlite3 -readonly "$DB" "SELECT group_concat(name, ' ') FROM sqlite_schema
    WHERE name IN ('avalon_records', 'kin_records', 'avalon_engine_movein');" 2>/dev/null) " || { echo unreadable; return; }
  if [[ "$has" = *" avalon_engine_movein "* ]]; then
    some="$(sqlite3 -readonly "$DB" 'SELECT EXISTS (SELECT 1 FROM avalon_engine_movein);' 2>/dev/null)" || { echo unreadable; return; }
    if [ "$some" = 1 ]; then echo moved; return; fi
  fi
  if [[ "$has" != *_records* ]]; then echo none; return; fi
  some="$(avalon_rows "$DB" 'SELECT EXISTS (SELECT 1 FROM avalon_records);')" || { echo unreadable; return; }
  if [ "$some" = 1 ]; then echo waiting; else echo none; fi
}

# Whether a build shows Spaces, and so has no screens for the old lists.
shows_spaces() { [ -f "$1/apps/server/src/avalon/spaceEngine/engine.ts" ]; }

# movein <build> <node version> [args]: that build's `avalon movein` on this host's data. Prints what it
# says without its steps for doing this by hand, which set AGREE to the code it asks for and AWAY to
# how long it says the server will be away.
movein() {
  local build="$1" node_version="$2" said status=0
  shift 2
  said="$(AVALON_ENABLED=true T3CODE_HOME="$HOME/.t3" mise exec "node@$node_version" -- \
    node "$build/apps/server/dist/bin.mjs" avalon movein "$@")" || status=$?
  AGREE="$(printf '%s\n' "$said" | sed -n '/^By hand:/,$s/.*--agreed \([0-9a-f]*\).*/\1/p')"
  AWAY="$(printf '%s\n' "$said" | sed -n '/^By hand:/,$s/^ *The server is away for \(.*\)\.$/\1/p')"
  printf '%s\n' "$said" | sed '/^By hand:/,$d'
  return "$status"
}

# The copies of the database from right before the move, under a name prune_backups leaves alone. Each
# has a folder `<copy>.before` with the settings of that moment and the build that ran then.
moves_kept() { ls -1d "$BACKUP_DIR"/before-spaces-*.sqlite 2>/dev/null || true; }

# drop_moves_kept [copy]: removes them all but that one, and what cut-off runs left of others.
drop_moves_kept() {
  local one
  for one in "$BACKUP_DIR"/before-spaces-*; do
    if [ -n "${1:-}" ] && [[ "$one" = "$1"* ]]; then continue; fi
    rm -rf "$one"
  done
}

# Moves the lists with the server stopped: all of them, or nothing changes. The move takes its own
# copy of the database first. Sets BACKUP. Fails with 2 when nobody can tell whether they moved, and
# keeps that copy.
move_lists() {
  local sha="$1" build="$2" node_version="$3" previous="$4" now
  keep_settings "$BACKUP_DIR/.settings" || return 1
  now="$(lists)"
  if [ "$now" = moved ]; then
    # A run that was cut off had moved them already, so its copy is the one to go back to.
    BACKUP="$(moves_kept | tail -n1)"
    [ -n "$BACKUP" ] || { say "the lists have moved, but the copy from before that isn't in $BACKUP_DIR any more."; return 1; }
    say "the lists had moved already, in a run that was cut off."
    return 0
  fi
  if [ "$now" != waiting ]; then
    # A copy from a run before this one may be all there is of the lists.
    BACKUP="$(moves_kept | tail -n1)"
    [ -z "$BACKUP" ] || return 2
    say "can't read $DB."
    return 1
  fi
  # Not moved, so the database holds all that copies from cut-off or undone moves do.
  drop_moves_kept
  BACKUP="$BACKUP_DIR/before-spaces-$(date -u +%Y%m%dT%H%M%SZ)-${sha:0:12}.sqlite"
  if keep_settings "$BACKUP.before" && printf '%s\n' "$previous" >"$BACKUP.before/build"; then
    movein "$build" "$node_version" --apply "${MOVE[@]}" --backup "$BACKUP" || true
    for _ in 1 2 3 4 5; do
      now="$(lists)"
      [ "$now" = unreadable ] || break
      sleep 2
    done
    if [ "$now" = moved ]; then return 0; fi
    if [ "$now" != waiting ]; then return 2; fi
  fi
  drop_moves_kept
  return 1
}

# KEEP_BACKUPS_BACKED_UP when the last nightly backup succeeded within 36 hours, else KEEP_BACKUPS.
backups_to_keep() {
  local good=""
  # backup.sh writes "ok" right before "lastGoodAt".
  if [ -f "$BACKUP_STATUS" ]; then good="$(sed -n 's/.*"ok":true,"lastGoodAt":\([0-9][0-9]*\).*/\1/p' "$BACKUP_STATUS")"; fi
  if [ -n "$good" ] && [ $(($(date +%s%3N) - good)) -le $((36 * 3600 * 1000)) ]; then
    echo "$KEEP_BACKUPS_BACKED_UP"
  else
    echo "$KEEP_BACKUPS"
  fi
}

# Keeps the newest update backups (backups_to_keep). Only files this script named are touched.
prune_backups() {
  [ -d "$BACKUP_DIR" ] || return 0
  ls -1 "$BACKUP_DIR" | { grep -E '^statev2-[0-9]{8}T[0-9]{6}Z-[0-9a-f]+\.sqlite$' || true; } | sort -r |
    tail -n +$(($(backups_to_keep) + 1)) | while IFS= read -r name; do rm -f "$BACKUP_DIR/$name"; done
  # Checking a copy read-only leaves these beside it.
  local side
  for side in "$BACKUP_DIR"/statev2-*.sqlite-{shm,wal}; do [ -e "${side%-*}" ] || rm -f "$side"; done
}

# The mount point and free bytes of the filesystem holding $1, or its nearest existing parent.
disk_of() {
  local dir="$1"
  until [ -e "$dir" ]; do dir="$(dirname "$dir")"; done
  df -PB1 "$dir" | awk 'NR == 2 { print $6, $4 }'
}

# space_short [build bytes]: empty when every disk the update writes to has room for it plus
# SPACE_HEADROOM; otherwise one sentence naming the short disk. The database counts once for its
# backup copy, and twice beside itself: a migration may grow it, and a rollback copies it back.
# The clone's own files are small beside SPACE_HEADROOM, but git leaves half of them on a full disk.
space_short() {
  local db=0 ext disk free mount dir bytes label
  local -A need=() what=()
  for ext in "" -wal; do
    if [ -f "$DB$ext" ]; then db=$((db + $(wc -c <"$DB$ext"))); fi
  done
  [ "$db" -gt 0 ] || [ -n "${1:-}" ] || return 0
  while IFS='|' read -r dir bytes label; do
    [ "$bytes" -gt 0 ] || continue
    disk="$(disk_of "$dir")"
    mount="${disk% *}"
    need[$mount]=$((${need[$mount]:-0} + bytes))
    what[$mount]+="${what[$mount]:+, }$label"
  done < <(printf '%s\n' "$BACKUP_DIR|$db|the database backup" "$(dirname "$DB")|$((2 * db))|room to migrate and roll back the database" \
    ${1:+"$BUILDS|$1|the new build"} ${REPO:+"$REPO|1|the scripts"})
  for mount in "${!need[@]}"; do
    free="$(disk_of "$mount")"
    free="${free#* }"
    if [ "$free" -lt $((need[$mount] + SPACE_HEADROOM)) ]; then
      echo "$mount has $(numfmt --to=iec "$free") free, and the update needs $(numfmt --to=iec $((need[$mount] + SPACE_HEADROOM))) there (${what[$mount]}, and $(numfmt --to=iec "$SPACE_HEADROOM") to spare)"
      return
    fi
  done
}

# Avalon's temp folder on the main disk: service.env's TMPDIR when it names one (avalon-server.env, read
# after it, repeats it so the host's choice stands), else ~/.cache/avalon-tmp. Keep in step with setup.sh.
avalon_tmpdir() {
  local dir=""
  if [ -f "$SERVICE_ENV" ]; then dir="$(sed -n 's/^ *\(export \)\{0,1\}TMPDIR=["'\'']\{0,1\}\(\/[^"'\'']*\).*/\2/p' "$SERVICE_ENV" | tail -n1)"; fi
  echo "${dir:-$HOME/.cache/avalon-tmp}"
}

server_url() {
  local port=""
  if [ -f "$SERVICE_ENV" ]; then port="$(sed -n 's/^ *\(export \)\{0,1\}T3CODE_PORT=["'\'']\{0,1\}\([0-9]*\).*/\2/p' "$SERVICE_ENV" | tail -n1)"; fi
  echo "http://127.0.0.1:${port:-3773}"
}

wait_for_answer() {
  local url="$1" waited=0
  until curl --fail -sS -o /dev/null --max-time 5 "$url/" 2>/dev/null; do
    [ "$waited" -lt "$ANSWER_TIMEOUT" ] || return 1
    sleep 5
    waited=$((waited + 5))
  done
}

service_problem() {
  local state restarts
  # systemctl show prints properties in its own order, so read them one at a time.
  state="$(systemctl --user show -P ActiveState avalon-server)"
  restarts="$(systemctl --user show -P NRestarts avalon-server)"
  if [ "$state" != active ] || [ "$restarts" != 0 ]; then
    echo "it didn't stay up (ActiveState=$state NRestarts=$restarts)"
  fi
}

# A build from before the rename has the file under ops/kin.
fence_version() {
  local file="$1"
  [ -f "$file" ] || file="${file/ops\/avalon/ops/kin}"
  sed -n 's/^FENCE_VERSION=\([1-9][0-9]*\)$/\1/p' "$file" 2>/dev/null || true
}

# Empty when the running build is healthy; otherwise one line saying what isn't.
health() {
  local build="$1" problem url want got
  # A build that crashes on boot still reads "active" right after restart; Restart=always hides it.
  sleep 15
  problem="$(service_problem)"
  if [ -n "$problem" ]; then echo "$problem"; return; fi
  url="$(server_url)"
  if ! wait_for_answer "$url"; then
    echo "it didn't answer on $url within ${ANSWER_TIMEOUT}s"
    return
  fi
  want="$(build_heads "$build")"
  got="$(db_heads)"
  if [ "$got" != "$want" ] || ! [[ "$want" =~ ^[1-9][0-9]*" "[1-9][0-9]*$ ]]; then
    echo "the database is at migrations ${got% *}/K${got#* }, the build expects ${want% *}/K${want#* }"
    return
  fi
  # One that crashed since it answered waits RestartSec for its next start, not yet counted as one.
  service_problem
}

switch_to() {
  ln -sfn "$1" "$CURRENT.new" && mv -T "$CURRENT.new" "$CURRENT"
}

# Puts back the backup taken before this update; the migrated database is kept beside it as
# $DB.failed-<sha>, or with the next free number after that: it may be the only copy of somebody's work.
# The way back from a move says after-move for failed: clean-temp.sh removes old failed ones, never those.
# Every step is checked: on failure it puts back what it moved and returns 1.
# Sets MIGRATED to where the migrated database is afterwards.
restore_db() {
  local sha="$1" name="$DB.${2:-failed}-${1:0:12}" kept tmp="$DB.restoring" ext n=1 moved=()
  kept="$name"
  while [ -e "$kept" ]; do n=$((n + 1)); kept="$name-$n"; done
  MIGRATED="$DB"
  rm -f "$tmp" "$tmp-wal" "$tmp-shm"
  # Copied and checked beside the database first, so a failed copy changes nothing.
  if [ ! -s "$BACKUP" ] || ! cp -p "$BACKUP" "$tmp" ||
    [ "$(wc -c <"$tmp")" != "$(wc -c <"$BACKUP")" ] ||
    [ "$(avalon_rows "$tmp" 'SELECT 1 FROM avalon_sql_migrations LIMIT 1;')" != 1 ] ||
    [ "$(sqlite3 -readonly "$tmp" 'PRAGMA quick_check;' 2>/dev/null)" != ok ]; then
    rm -f "$tmp" "$tmp-wal" "$tmp-shm"
    say "couldn't copy $BACKUP to $tmp intact, so the database was left as $sha migrated it."
    return 1
  fi
  rm -f "$tmp-wal" "$tmp-shm"
  # The migrated database's -wal and -shm go with it: a stale WAL beside the restored file would be
  # replayed into it. Folded in where that works, and moved first, so a run cut off here still has a
  # database that says what it is, and the next run takes it to the same name.
  if [ -f "$DB" ]; then sqlite3 "$DB" 'PRAGMA wal_checkpoint(TRUNCATE);' >/dev/null 2>&1 || true; fi
  for ext in -wal -shm ""; do
    [ -e "$DB$ext" ] || continue
    if mv -f "$DB$ext" "$kept$ext"; then moved+=("$ext"); else
      put_back "$kept" ${moved[@]+"${moved[@]}"}
      rm -f "$tmp"
      say "couldn't move $DB$ext aside."
      return 1
    fi
  done
  bash "$(dirname "$SELF")/went-back.sh" "$(dirname "$DB")" "$tmp" update "$kept" ||
    say "WARNING: couldn't mark the database as an earlier copy. Phones may still show what was written after it."
  if ! mv -f "$tmp" "$DB"; then
    rm -f "$(dirname "$DB")/avalon-went-back.json"
    put_back "$kept" ${moved[@]+"${moved[@]}"}
    say "couldn't rename $tmp to $DB."
    return 1
  fi
  MIGRATED="$kept"
  say "restored the database from $BACKUP; the one $sha migrated is kept as $kept."
  if [ -z "${2:-}" ]; then
    say "WARNING: Changes made after the switch are missing from the app. Save $kept and any -wal and -shm files elsewhere before cleanup. Compare both copies before retrying."
  fi
}

# put_back <kept> <ext...>: moves the migrated database's files back to $DB. Sets MIGRATED.
put_back() {
  local kept="$1" ext
  shift
  MIGRATED="$DB"
  for ext in "$@"; do mv -f "$kept$ext" "$DB$ext" || MIGRATED="$kept"; done
}

# Keep the newest complete builds, the running one and the previous one. Interrupted
# builds (no dist/bin.mjs) and builds that failed their health check take no slot and are removed.
prune_builds() {
  local build="$1" previous="$2" kept=1 dir
  if [ -n "$previous" ] && [ "$previous" != "$build" ]; then kept=2; fi
  while IFS= read -r dir; do
    dir="${dir%/}"
    if [ "$dir" = "$build" ] || [ "$dir" = "$previous" ] || [ "$dir" -ef "$CURRENT" ]; then continue; fi
    if [ -f "$dir/apps/server/dist/bin.mjs" ] && [ ! -e "$dir/.failed" ] && [ "$kept" -lt "$KEEP_BUILDS" ]; then
      kept=$((kept + 1))
      continue
    fi
    git -C "$REPO" worktree remove --force "$dir" 2>/dev/null || rm -rf "$dir"
  done < <(ls -1dt "$BUILDS"/*/ 2>/dev/null)
  git -C "$REPO" worktree prune
}

# Keeps the file it replaces as $ENV_FILE.prev. Returns 1 on any failed step, with $ENV_FILE untouched.
write_env_file() {
  local tmp
  mkdir -p "$(dirname "$ENV_FILE")" || return 1
  rm -f "$ENV_FILE.prev"
  if [ -f "$ENV_FILE" ]; then cp -p "$ENV_FILE" "$ENV_FILE.prev" || { rm -f "$ENV_FILE.prev"; return 1; }; fi
  tmp="$(mktemp "$ENV_FILE.XXXXXX")" || return 1
  if ! printf '%s\n' \
    "AVALON_ENABLED=true" \
    "PATH=$HOME/.local/bin:$HOME/.local/share/mise/shims:/usr/local/bin:/usr/bin:/bin" \
    "AVALON_REPO=$REPO" \
    "AVALON_CHECKOUT=$CURRENT" \
    "AVALON_NODE_VERSION=$1" \
    "TMPDIR=$(avalon_tmpdir)" \
    ${2:+"AVALON_BUILD_COMMIT=$2"} >"$tmp" || ! chmod 600 "$tmp" || ! mv -f "$tmp" "$ENV_FILE"; then
    rm -f "$tmp"
    return 1
  fi
}

install_units() {
  local unit
  mkdir -p "$UNIT_DIR" || return 1
  for unit in avalon-server.service avalon-litestream.service avalon-backup.service avalon-backup.timer avalon-temp-clean.service avalon-temp-clean.timer; do
    # A build from before a unit existed leaves that unit as it is.
    [ -f "$1/ops/avalon/host/$unit" ] || continue
    cmp -s "$1/ops/avalon/host/$unit" "$UNIT_DIR/$unit" ||
      install -m 0644 "$1/ops/avalon/host/$unit" "$UNIT_DIR/$unit" || return 1
  done
  # The `avalon` command that exports and the docs tell the owner to run. setup.sh installs it too;
  # a host set up before it existed gets it here.
  [ -f "$1/ops/avalon/host/avalon" ] || return 0
  mkdir -p "$HOME/.local/bin" || return 1
  cmp -s "$1/ops/avalon/host/avalon" "$HOME/.local/bin/avalon" ||
    install -m 0755 "$1/ops/avalon/host/avalon" "$HOME/.local/bin/avalon" || return 1
}

agent_tools_stamp() {
  local dir="$1"
  if find "$dir" -maxdepth 0 -printf '' >/dev/null 2>&1; then
    find "$dir" -printf '%P\t%y\t%s\t%T@\t%m\t%l\n' 2>/dev/null | LC_ALL=C sort | cksum
  else
    find "$dir" -print0 2>/dev/null | LC_ALL=C sort -z | xargs -0 stat -f '%N %HT %z %m %p %Y' 2>/dev/null | cksum
  fi
}

# Copies avalon's local toolchains (mise installs, Claude CLI, avalon-tools, fonts) as avalon into
# /var/lib/avalon-agent/tools (2750 avalon:avalon-agent, mounted read-only into avalon-agent@.service)
# so root never resolves or bind-mounts paths under ~avalon. Skips cleanly when the fence
# tools folder does not exist yet or a tree has not changed since the last sync.
sync_agent_tools() {
  [ -d "$AGENT_TOOLS_DIR" ] && [ ! -L "$AGENT_TOOLS_DIR" ] && [ -w "$AGENT_TOOLS_DIR" ] || return 0
  (
    # Inherit the tools folder's setgid group (avalon-agent) without calling chmod on parent
    # dirs (which would clear S_ISGID for non-members on Linux).
    umask 027
    local src rel dst parent stage old stamp stamp_file tools="$HOME/.t3/avalon-tools"
    # Under its old name until adopt-kin-host.sh has run; the same files after it.
    [ -d "$tools" ] || tools="$HOME/.t3/kin-tools"
    # Only the executables belong in the fence. Provider data directories also hold credentials.
    local binary
    for binary in "$HOME/.local/bin/codex" "$HOME/.local/bin/agy" "$HOME/.opencode/bin/opencode"; do
      [ -f "$binary" ] && [ -x "$binary" ] || continue
      dst="$AGENT_TOOLS_DIR/bin/${binary##*/}"
      mkdir -p "$AGENT_TOOLS_DIR/bin" || return 1
      cmp -s "$binary" "$dst" && continue
      stage="$(mktemp "$AGENT_TOOLS_DIR/bin/.stage-XXXXXX")" || return 1
      install -m 0750 "$binary" "$stage" && mv -f "$stage" "$dst" || return 1
    done
    local cp_args=(-RP --preserve=mode,timestamps)
    cp --version >/dev/null 2>&1 || cp_args=(-RP)
    for pair in \
      "$HOME/.local/share/mise/installs|mise/installs" \
      "$HOME/.local/share/claude|claude" \
      "$tools|avalon-tools" \
      "$HOME/.local/share/fonts|fonts"; do
      src="${pair%%|*}"
      rel="${pair#*|}"
      [ -d "$src" ] && [ ! -L "$src" ] || continue
      dst="$AGENT_TOOLS_DIR/$rel"
      parent="$(dirname "$dst")"
      mkdir -p "$parent" || return 1
      stamp="$(agent_tools_stamp "$src")" || return 1
      stamp_file="$parent/.stamp-$(basename "$dst")"
      if [ -d "$dst" ] && [ -f "$stamp_file" ] && [ "$(cat "$stamp_file" 2>/dev/null)" = "$stamp" ]; then
        continue
      fi
      stage="$(mktemp -d "$parent/.stage-XXXXXX")" || return 1
      old="$parent/.old-$(basename "$dst")-$$"
      if ! cp "${cp_args[@]}" "$src/." "$stage/" || ! chmod -R g+rX,o-w "$stage"; then
        rm -rf "$stage"
        return 1
      fi
      rm -rf "$old"
      if [ -e "$dst" ]; then
        if ! mv "$dst" "$old"; then
          rm -rf "$stage"
          return 1
        fi
      fi
      if ! mv "$stage" "$dst"; then
        if [ -e "$old" ]; then mv "$old" "$dst" || true; fi
        rm -rf "$stage"
        return 1
      fi
      rm -rf "$old"
      printf '%s\n' "$stamp" >"$stamp_file" || return 1
    done
  )
}

# Notifies avalon when the root-owned runner copy at /opt/avalon-agent lags behind the new build.
check_opt_runner_drift() {
  local build="$1" file
  [ -d "$AGENT_OPT_DIR" ] && [ -f "$build/ops/avalon/agent/runner.ts" ] || return 0
  for file in runner.ts client.ts protocol.ts credentialProxy.ts internetRule.ts providers.ts inside.sh selftest.sh package.json package-lock.json; do
    [ -f "$build/ops/avalon/agent/$file" ] || continue
    if [ ! -f "$AGENT_OPT_DIR/$file" ] || ! cmp -s "$build/ops/avalon/agent/$file" "$AGENT_OPT_DIR/$file"; then
      say "agent runner files changed ($file); update the root-owned copy with: sudo git -C /root/avalon-ops pull --ff-only && sudo /root/avalon-ops/ops/avalon/host/setup.sh"
      return 0
    fi
  done
}

stop_server() {
  local state pid
  if ! systemctl --user stop avalon-server; then
    # On first installation the unit may not exist yet. A bus error is not proof of absence.
    [ "${1:-}" = first-install ] && [ "$(systemctl --user show -P LoadState avalon-server)" = not-found ] || return 1
    [ "$(systemctl --user show -P ActiveState avalon-server)" = inactive ]
    return
  fi
  state="$(systemctl --user show -P ActiveState avalon-server)" || return 1
  pid="$(systemctl --user show -P MainPID avalon-server)" || return 1
  [ "$pid" = 0 ] || return 1
  case "$state" in
    inactive)
      # Rollback also clears the start limit a crash-looping build may have hit.
      if [ "${1:-}" = rollback ]; then systemctl --user reset-failed avalon-server 2>/dev/null || true; fi ;;
    failed) systemctl --user reset-failed avalon-server ;;
    *) return 1 ;;
  esac
}

# Stops avalon-litestream before a database swap/rollback and verifies it is no longer running or activating.
LITESTREAM_WAS_ACTIVE=""
stop_litestream_if_active() {
  local state=""
  state="$(systemctl --user show -P ActiveState avalon-litestream 2>/dev/null || true)"
  if [ "$state" = "active" ] || [ "$state" = "activating" ] || [ "$state" = "reloading" ] ||
    systemctl --user is-active --quiet avalon-litestream 2>/dev/null ||
    systemctl --user is-enabled --quiet avalon-litestream 2>/dev/null; then
    LITESTREAM_WAS_ACTIVE=1
  fi
  # Always stop if active, activating (crash-looping), enabled, or installed; never swallow stop failures.
  if [ -n "$LITESTREAM_WAS_ACTIVE" ] || [ "$state" = "deactivating" ] ||
    systemctl --user cat avalon-litestream >/dev/null 2>&1; then
    if ! systemctl --user stop avalon-litestream; then
      say "couldn't stop avalon-litestream before restoring the database."
      return 1
    fi
    state="$(systemctl --user show -P ActiveState avalon-litestream 2>/dev/null || true)"
    if systemctl --user is-active --quiet avalon-litestream 2>/dev/null ||
      [ "$state" = "active" ] || [ "$state" = "activating" ] || [ "$state" = "reloading" ] || [ "$state" = "deactivating" ]; then
      say "avalon-litestream is still ${state:-active} after stop; refusing to restore the database."
      return 1
    fi
  fi
}
restart_litestream_if_needed() {
  if [ -n "$LITESTREAM_WAS_ACTIVE" ]; then
    systemctl --user start avalon-litestream 2>/dev/null ||
      say "warning: couldn't restart avalon-litestream; check systemctl --user status avalon-litestream."
    LITESTREAM_WAS_ACTIVE=""
  fi
}

# Back to the previous build's settings, env file, units and link after a failure. Returns 1 if any step fails.
restore_previous() {
  local previous="$1" ok=0
  put_settings_back "$BACKUP_DIR/.settings" || ok=1
  if [ -f "$ENV_FILE.prev" ]; then mv -f "$ENV_FILE.prev" "$ENV_FILE" || ok=1; fi
  install_units "$previous" || ok=1
  switch_to "$previous" || ok=1
  systemctl --user daemon-reload || ok=1
  return "$ok"
}

# hand_over execs the merged updater. Re-lock its inherited open file description, never
# close it and race another updater. A marker alone isn't proof of a lock.
acquire_state_lock() {
  local lock="${1:-$STATE_LOCK}"
  if [ "${AVALON_UPDATE_HANDED_OVER:-}" != 1 ] || [ ! /dev/fd/8 -ef "$lock" ]; then
    mkdir -p "$(dirname "$lock")" || return 1
    exec 8>>"$lock" || return 1
  fi
  flock -n 8
}

node_version_of() {
  sed -n '/"engines"/,/}/s/.*"node": *"\([^"]*\)".*/\1/p' "$1/package.json" | head -n1
}

# Whether the build that runs is from before the rename: it writes agents' files in the old sandbox, so
# only adopt-kin-host.sh, which can copy them, may put a new build in its place.
before_rename() {
  if [ -L "$HOME/kin-current" ]; then return 0; fi
  [[ "$(readlink "$HOME/avalon-current" 2>/dev/null)" == */kin-builds/* ]]
}

# The oldest sqlite3 that opens the database once this version has used it, and the one here when that
# is older.
SQLITE_NEEDED=3.44
sqlite_too_old() {
  local have
  have="$(sqlite3 --version 2>/dev/null | cut -d' ' -f1)" || true
  if [ "$(printf '%s\n%s\n' "$SQLITE_NEEDED" "${have:-0}" | sort -V | head -n1)" != "$SQLITE_NEEDED" ]; then echo "${have:-missing}"; fi
}

# undo_move: back to the lists, the settings and the build from right before the move to Spaces. What was
# written since is lost to the app; the database that has it is kept beside the restored one. Cut off
# anywhere, it can be run again: it never puts the copy over a database that is back already.
undo_move() {
  local build running problem kept
  running="$(readlink "$CURRENT" 2>/dev/null || true)"
  BACKUP="$(moves_kept | tail -n1)"
  if [ -z "$BACKUP" ] || ! build="$(cat "$BACKUP.before/build" 2>/dev/null)" || [ -z "$build" ]; then
    say "there is no copy from right before a move in $BACKUP_DIR, so there is nothing to go back to. Nothing changed."
    return 1
  fi
  if [ ! -f "$build/apps/server/dist/bin.mjs" ]; then
    say "the build to go back to, $build, isn't on this host any more. Nothing changed; the copy from before the move is $BACKUP."
    return 1
  fi
  if ! stop_server rollback; then
    say "could not verify avalon-server stopped, so nothing was restored. See $STATUS."
    return 1
  fi
  if ! stop_litestream_if_active; then
    systemctl --user start avalon-server || true
    say "nothing was restored; the server runs ${running:-nothing} again."
    return 1
  fi
  if [ "$(lists)" = waiting ]; then
    # No glob in the variable: `ls` finds none on a host where the move never got that far.
    kept="$(ls -1dt "$DB".after-move-* 2>/dev/null | grep -Ev -- '-(wal|shm)$' | head -n1 || true)"
    say "the lists from before the move are back already."
  elif restore_db "$(basename "${running:-unknown}")" after-move; then
    kept="$MIGRATED"
  else
    systemctl --user start avalon-server || true
    restart_litestream_if_needed
    say "nothing was restored; the server runs ${running:-nothing} again. Run this again when that is put right."
    return 1
  fi
  # Once the link says so, the old build may have run since: its settings are newer than the copy's.
  if [ "$running" != "$build" ] && ! put_settings_back "$BACKUP.before"; then
    say "the lists are back, but the settings from before the move are not. avalon-server is stopped. Make room on the disk, then run this again."
    return 1
  fi
  if ! { write_env_file "$(node_version_of "$build")" "$(basename "$build")" && install_units "$build" && switch_to "$build" &&
    systemctl --user daemon-reload && systemctl --user restart avalon-server; }; then
    say "the lists are back, but $build couldn't be started. avalon-server is stopped. Run this again; if it says the same, see $STATUS."
    return 1
  fi
  rm -f "$ENV_FILE.prev"
  restart_litestream_if_needed
  problem="$(health "$build")"
  if [ -n "$problem" ]; then
    say "the lists are back and $build was started, but it is not healthy: $problem. Run this again; if it says the same, see $STATUS."
    return 1
  fi
  say "you are back on the version from before the move, with the lists, files and settings of that moment. It is running and healthy."
  say "mail and posts sent after the move really went out, but the app no longer knows it. Check your sent mail before you tap Send or Confirm on an older card."
  [ -z "$kept" ] || say "what was written after the move is only in $kept. Nothing deletes that file."
  if before_rename && [ -d "$AGENT_TOOLS_DIR" ]; then
    say "what sandboxed agents wrote in their folders after the move stays in ${AGENT_TOOLS_DIR%/tools}/work. Nothing deletes it, and it is there again if you move again."
  fi
}

# What the owner is told once the lists are in Spaces, also by a run that finds it all done.
say_way_back() {
  local backup
  backup="$(moves_kept | tail -n1)"
  if [ "$(lists)" != moved ] || [ ! -f "$backup.before/build" ]; then return 0; fi
  say "the lists are in Spaces. To go back to how it was, without anything written from now on, run: $SELF --undo-move"
}

# From a finished build to a running one: stop, back up, switch, start, check, and go back on failure.
# Every way out ends with one update.sh: line saying what runs now.
deploy() {
  local sha="$1" build="$2" previous="$3" node_version="$4" before problem moved=0
  local has_previous=""
  # A move can also happen under the build that runs: then that one is started again if it fails.
  if [ -n "$previous" ] && { [ "$previous" != "$build" ] || [ "${#MOVE[@]}" -gt 0 ]; } && [ -f "$previous/apps/server/dist/bin.mjs" ]; then has_previous=1; fi
  before="$(db_state)"
  local want got="${before% *}"
  want="$(build_heads "$build")"
  if [ "${got% *}" -gt "${want% *}" ] || [ "${got#* }" -gt "${want#* }" ]; then
    say "the database is at migrations ${got% *}/K${got#* }, the build expects ${want% *}/K${want#* }. Refusing a downgrade; nothing stopped."
    return 1
  fi
  problem="$(space_short)"
  if [ -n "$problem" ]; then
    say "not enough disk space: $problem. Nothing changed; the server still runs ${previous:-nothing}."
    return 1
  fi
  wait_for_turns
  # Stopped first, so the backup holds every write the previous build made.
  if ! stop_server "${previous:-first-install}"; then
    problem="could not verify avalon-server stopped. No backup or switch attempted."
    if [ -z "$has_previous" ]; then
      say "$problem No previous build to start. See $STATUS."
    elif systemctl --user start avalon-server && wait_for_answer "$(server_url)"; then
      say "$problem The previous build is running and answering."
    else
      say "$problem Could not confirm the previous build is running. See $STATUS."
    fi
    return 1
  fi
  # The move compares the whole database with its copy, so nothing else may write to it meanwhile.
  if [ "${#MOVE[@]}" -gt 0 ] && ! stop_litestream_if_active; then problem=1; fi
  if [ -n "$problem" ]; then
    moved=1
  elif [ "${#MOVE[@]}" -gt 0 ]; then
    move_lists "$sha" "$build" "$node_version" "$previous" || moved=$?
  else
    backup_db "$sha" || moved=$?
  fi
  if [ "$moved" -eq 2 ]; then
    LITESTREAM_WAS_ACTIVE=""
    say "can't read $DB, so nobody can say whether the lists moved. avalon-server is stopped, and the database from before the move is kept: $BACKUP. Find out what holds or broke $DB, then run the same command again."
    return 1
  fi
  if [ "$moved" -ne 0 ]; then
    systemctl --user start avalon-server || true
    restart_litestream_if_needed
    say "nothing changed; the server runs ${previous:-nothing} again."
    return 1
  fi
  if ! { write_env_file "$node_version" "${PUBLISHED:-}" && install_units "$build" && touch "$build" && switch_to "$build" &&
    systemctl --user daemon-reload; }; then
    say "couldn't switch to $sha (env file, units or link)."
    # Only a move has touched the database by now.
    if [ "${#MOVE[@]}" -gt 0 ] && ! { stop_litestream_if_active && restore_db "$sha"; }; then
      rm -f "$CURRENT"
      LITESTREAM_WAS_ACTIVE=""
      say "couldn't put the database back either; avalon-server is stopped. Good copy from before the move: $BACKUP."
    elif [ -z "$has_previous" ]; then
      rm -f "$CURRENT"
      say "no previous build; avalon-server is stopped."
    elif restore_previous "$previous" && systemctl --user start avalon-server; then
      say "the server runs $previous again."
    else
      say "couldn't put $previous back; avalon-server is stopped. See $STATUS."
    fi
    restart_litestream_if_needed
    return 1
  fi
  systemctl --user restart avalon-server || true
  if [ "${#MOVE[@]}" -gt 0 ]; then restart_litestream_if_needed; fi
  problem="$(health "$build")"
  if [ -z "$problem" ]; then
    rm -f "$ENV_FILE.prev"
    say "running $sha, healthy: up, answering, migrations at $(db_heads | sed 's/ /\/K/'). Previous build: ${previous:-none}."
    systemctl --user enable --now avalon-temp-clean.timer 2>/dev/null ||
      say "couldn't turn on the hourly temp clean; see systemctl --user status avalon-temp-clean.timer."
    prune_builds "$build" "$previous"
    prune_backups
    if [ "${#MOVE[@]}" -gt 0 ]; then
      drop_moves_kept "$BACKUP"
      say_way_back
    fi
    if [ -n "$has_previous" ] && { [ -e "$FENCE_MARKER" ] || [ -d "$AGENT_OPT_DIR" ]; } &&
      [ "$(fence_version "$previous/ops/avalon/host/fence-version")" != "$(fence_version "$build/ops/avalon/host/fence-version")" ]; then
      say "sandbox version changed. $sha is running; as root, update /root/avalon-ops to $sha and rerun /root/avalon-ops/ops/avalon/host/setup.sh."
      return 42
    fi
    return 0
  fi

  say "$sha is not healthy: $problem."
  [ "$previous" = "$build" ] || touch "$build/.failed" || true
  if ! stop_server rollback; then
    say "ROLLBACK STOPPED: could not verify avalon-server stopped. Left $build and $DB in place. Check systemctl --user status avalon-server before recovery. Backup: ${BACKUP:-none}."
    return 1
  fi
  if [ -z "$has_previous" ]; then
    # First install: nothing to go back to. Stop the crash loop so a rerun rebuilds.
    rm -f "$CURRENT"
    say "no previous build; avalon-server is stopped. $build is kept for inspection."
    return 1
  fi
  # The previous build goes back with its own Node version, and its own schema when this one migrated.
  if [ -n "$BACKUP" ] && { [ "${#MOVE[@]}" -gt 0 ] || [ "$(db_state)" != "$before" ]; }; then
    MIGRATED="$DB"
    if ! stop_litestream_if_active || ! restore_db "$sha"; then
      # Down with its data intact beats up and empty: never start on a database we couldn't restore.
      # No link either, so a reboot can't start the previous build on the migrated database.
      restore_previous "$previous" || true
      rm -f "$CURRENT"
      say "ROLLBACK STOPPED: avalon-server is NOT running and its data is intact. Good copy from before the update: $BACKUP. Database $sha migrated: $MIGRATED. Free disk space, then run: bash -c 'source \"\$1\" && user_bus && stop_server && stop_litestream_if_active && BACKUP=\"\$2\" && restore_db \"\$3\" && switch_to \"\$4\" && systemctl --user start avalon-server && { ! systemctl --user is-enabled --quiet avalon-litestream 2>/dev/null || systemctl --user start avalon-litestream; }' _ '$SELF' '$BACKUP' '$sha' '$previous'"
      return 1
    fi
  fi
  local stopped_note=""
  [ -n "$LITESTREAM_WAS_ACTIVE" ] && stopped_note=" (avalon-litestream is stopped too)"
  if ! restore_previous "$previous"; then
    say "rollback to $previous failed; avalon-server is stopped${stopped_note}. See $STATUS."
    return 1
  fi
  if ! systemctl --user restart avalon-server; then
    say "rollback restart failed; avalon-server is stopped${stopped_note}. See $STATUS."
    return 1
  fi
  restart_litestream_if_needed
  problem="$(health "$previous")"
  if [ -n "$problem" ]; then
    say "rolled back to $previous, but it is not healthy: $problem. See $STATUS."
    return 1
  fi
  say "rolled back to $previous. $build is kept for inspection until the next good update."
  return 1
}

main() {
  set -euo pipefail
  case "$(id -un)" in
    avalon | kin) ;; # kin: a host from before the rename keeps its account.
    *) say "run this as avalon, not $(id -un)."; exit 1 ;;
  esac
  # Protect the clone and build selection as well as the eventual state swap and pruning.
  if ! acquire_state_lock; then
    say "cannot lock $STATE_LOCK; another update, backup or restore may be running. Nothing changed."
    exit 1
  fi
  # Bash saves fd 8 privately during each function, so detached git or build children
  # cannot prolong the lock. Only the replacement updater inherits it across exec.
  local old_build=""
  prepare_update "$@" 8>&-
  hand_over "$@"
  build_and_deploy "$@" 8>&-
}

prepare_update() {
  # On a host with a build from before the rename, adopt-kin-host.sh does the move, in one stop with all
  # that only root can do. Until then only what stops nothing, or goes back, runs here.
  if before_rename; then
    old_build=1
    if [ -L "$HOME/kin-current" ]; then CURRENT="$HOME/kin-current"; ENV_FILE="$HOME/.config/kin/kin-server.env"; fi
    case "${AVALON_ADOPTING:-} ${1:-} ${2:-}" in
      "1 "* | " --sync-tools "* | " --undo-move "* | *" --rehearse") ;;
      *) say "this host still runs the version from before the rename. As root, run $ADOPT --rehearse. Nothing changed."; exit 1 ;;
    esac
  fi
  if [ "${1:-}" = "--sync-tools" ]; then
    if [ ! -d "$AGENT_TOOLS_DIR" ] || [ -L "$AGENT_TOOLS_DIR" ] || [ ! -w "$AGENT_TOOLS_DIR" ]; then
      say "Cannot sync agent tools to $AGENT_TOOLS_DIR. Check the installed sandbox and its permissions."
      exit 1
    fi
    sync_agent_tools
    say "synced agent tools to $AGENT_TOOLS_DIR."
    exit 0
  fi
  user_bus
  # Read only this one: sourcing the file would replace this shell's PATH with the unit's.
  local named=""
  if [ -f "$ENV_FILE" ]; then named="$(sed -n 's/^\(AVALON\|KIN\)_REPO=//p' "$ENV_FILE" | tail -n1)"; fi
  REPO="${named:-$HOME/t3code}"
  if [ "${1:-}" = "--undo-move" ]; then
    undo_move
    exit
  fi

  # The build (install, compile, cc) and its tests write here, not to a small /tmp.
  TMPDIR="$(avalon_tmpdir)"
  export TMPDIR
  mkdir -p "$TMPDIR"
  if [ -O "$TMPDIR" ]; then chmod 700 "$TMPDIR"; fi

  case "$(git -C "$REPO" branch --show-current)" in
    main) ;;
    *) say "$REPO is not on the release branch (main)."; exit 1 ;;
  esac
  [ -f "$REPO/.env" ] || { say "$REPO/.env is missing (cp .env.example .env)."; exit 1; }

  # The first look at the disk, before git changes a file. The second counts the build.
  local short
  short="$(space_short)"
  if [ -n "$short" ]; then
    say "not enough disk space: $short. Nothing changed."
    exit 1
  fi
  if [ -n "${2:-}" ] && [ -f "$BUILDS/$1/apps/server/dist/.built" ]; then
    # A rehearsal fetched and built it, so a network that is down can't stop this halfway.
    DEPLOY_REF=refs/remotes/origin/main
  else
    DEPLOY_REF="$(fetch_deploy_ref)"
  fi
  SHA="$(deploy_target "${1:-}")"
  # An older commit than the clone's leaves the clone as it is; the build is a worktree at $SHA.
  fast_forward "$SHA"
}

build_and_deploy() {
  # The memory repo's memory-check fetches its pin from GitHub, so only a pushed commit is offered.
  PUBLISHED="$SHA"
  git -C "$REPO" merge-base --is-ancestor "$SHA" "$DEPLOY_REF" || PUBLISHED=""
  BUILD="$BUILDS/$SHA"
  PREVIOUS="$(readlink "$CURRENT" 2>/dev/null || true)"
  # Recovery below may choose a different rollback build from the one the link points at.
  local selected="$PREVIOUS"

  local rehearse="" where spaces="" short
  where="$(lists)"
  if git -C "$REPO" cat-file -e "$SHA:apps/server/src/avalon/spaceEngine/engine.ts" 2>/dev/null; then spaces=1; fi
  short="$(sqlite_too_old)"
  if [ -n "$spaces" ] && [ -n "$short" ]; then
    say "this host's sqlite3 is $short, and this version needs $SQLITE_NEEDED or newer to check, back up and go back. Nothing changed. Put a newer one from https://sqlite.org/download.html at /usr/local/bin/sqlite3, then run this again."
    exit 1
  fi
  if [ -n "$spaces" ] && [ "$where" = unreadable ]; then
    say "couldn't read $DB, so nothing changed: $(sqlite3 -readonly "$DB" 'SELECT count(*) FROM sqlite_schema;' 2>&1 | tail -n1)"
    exit 1
  fi
  if [ -n "$spaces" ] && [ "$where" = waiting ] &&
    ! git -C "$REPO" cat-file -e "$SHA:apps/server/src/avalon/spaceEngine/movein/command.ts" 2>/dev/null; then
    say "this version can't move your old lists into Spaces any more. Nothing changed. Update to the last one that can, then to this one: $(if [ -n "$old_build" ]; then echo "git -C ${ADOPT%/ops/*} checkout -B main $LAST_TO_MOVE, then sudo $ADOPT"; else echo "$SELF $LAST_TO_MOVE"; fi) --rehearse"
    exit 1
  fi
  case "${2:-}" in
    "")
      if [ -n "$spaces" ] && [ "$where" = waiting ]; then
        say "this version keeps your lists in Spaces, and they haven't moved yet. Nothing changed. Try the move first, while the server stays up: $SELF $SHA --rehearse"
        exit 1
      fi ;;
    --rehearse)
      rehearse=1
      if [ "$where" = moved ] && [ -n "$PREVIOUS" ] && ! shows_spaces "$PREVIOUS"; then
        say "the lists have moved already, in a run that was cut off. Nothing changed now. Finish it with: $(if [ -n "$old_build" ]; then echo "sudo $ADOPT"; else echo "$SELF $SHA"; fi) --agreed $(cat "$BUILD/.rehearsed" 2>/dev/null)"
        exit 1
      fi
      if [ "$where" = moved ]; then say_way_back; say "nothing is left to rehearse. Nothing changed."; exit 0; fi ;;
    --agreed)
      [ -n "${3:-}" ] || { say "add the code the rehearsal printed: $SELF $SHA --agreed <code>. Nothing changed."; exit 1; }
      # A code that was mistyped is found here, and not once the server is down.
      if [ "$where" = waiting ] && [ -s "$BUILD/.rehearsed" ] && [ "$(cat "$BUILD/.rehearsed")" != "$3" ]; then
        say "$3 isn't the code the last rehearsal printed. Nothing changed. Read its list again: $SELF $SHA --rehearse"
        exit 1
      fi
      # Moved long ago, or never any lists: then this is an update like any other.
      if [ "$where" = waiting ] || { [ "$where" = moved ] && ! shows_spaces "$PREVIOUS"; }; then MOVE=("${@:2}"); fi ;;
    *) say "unknown option $2. Nothing changed."; exit 1 ;;
  esac

  # A run cut off while it went back can leave the new build chosen, on lists that haven't moved.
  local ran
  ran="$(moves_kept | tail -n1)"
  ran="$(cat "$ran.before/build" 2>/dev/null || true)"
  if [ -n "$spaces" ] && [ "$where" = waiting ] && shows_spaces "$PREVIOUS" && [ -f "$ran/apps/server/dist/bin.mjs" ]; then PREVIOUS="$ran"; fi

  if [ "$PREVIOUS" = "$BUILD" ] && [ -f "$BUILD/apps/server/dist/bin.mjs" ] && [ -z "$rehearse" ] && [ "${#MOVE[@]}" -eq 0 ]; then
    # A run cut off after the switch leaves it chosen and perhaps not started.
    local problem=""
    if [ "$(systemctl --user show -P ActiveState avalon-server)" != active ]; then
      say "$SHA is chosen but wasn't running; starting it."
      systemctl --user start avalon-server || true
    fi
    problem="$(health "$BUILD")"
    if [ -n "$problem" ]; then
      say "$SHA is not healthy: $problem. See $STATUS."
      say_way_back
      exit 1
    fi
    say "already running $SHA."
    say_way_back
    exit 0
  fi

  local node_version
  if [ -n "${2:-}" ] && [ -f "$BUILD/apps/server/dist/.built" ] && [ ! -e "$BUILD/.failed" ]; then
    say "using the build of $SHA that is here already."
    node_version="$(node_version_of "$BUILD")"
  else
    # A build is about the size of the one running now.
    short="$(space_short "$( [ -d "$PREVIOUS" ] && du -sb "$PREVIOUS/" | cut -f1 || echo 0)")"
    if [ -n "$short" ]; then
      say "not enough disk space: $short. Nothing changed; the server still runs ${PREVIOUS:-nothing}."
      exit 1
    fi
    mkdir -p "$BUILDS"
    if [ "$BUILD" -ef "$CURRENT" ]; then
      say "refusing to rebuild the selected worktree $BUILD in place. Nothing stopped."
      exit 1
    fi
    if [ -e "$BUILD" ]; then git -C "$REPO" worktree remove --force "$BUILD" 2>/dev/null || rm -rf "$BUILD"; fi
    git -C "$REPO" worktree prune
    git -C "$REPO" worktree add --quiet --detach "$BUILD" "$SHA"
    trap 'say "build of $SHA failed; the server still runs ${PREVIOUS:-nothing}."; git -C "$REPO" worktree remove --force "$BUILD" 2>/dev/null || rm -rf "$BUILD"' ERR
    # The build's .env may hold only the public identifiers .env.example names: anything that can
    # read the build can read it. Settings and secrets go in ~/.t3/service.env.
    local allowed extra lib
    allowed="$(sed -n 's/^#\{0,1\} *\([A-Za-z_][A-Za-z0-9_]*\)=.*/\1/p' "$BUILD/.env.example" | sort -u)"
    extra="$(sed -n 's/^ *\(export \)\{0,1\}\([A-Za-z_][A-Za-z0-9_]*\)=.*/\2/p' "$REPO/.env" | sort -u |
      comm -23 - <(printf '%s\n' "$allowed") | tr '\n' ' ')"
    if [ -n "$extra" ]; then
      say "$REPO/.env sets ${extra}which .env.example doesn't name. The build's .env is for public identifiers only, so remove them; server settings go in ~/.t3/service.env."
      false
    fi
    cp -p "$REPO/.env" "$BUILD/.env"

    node_version="$(node_version_of "$BUILD")"
    [ -n "$node_version" ] || { say "no engines.node in package.json."; false; }
    mise install "node@$node_version"

    cd "$BUILD"
    # Unattended, like scripts/setup-worktree.ts: a stale lockfile must fail, not be rewritten.
    mise exec "node@$node_version" -- vp i --frozen-lockfile -- --yes </dev/null
    (cd apps/server && mise exec "node@$node_version" -- vp test run avalon-contract)
    if ! sync_agent_tools; then
      say "warning: could not sync agent tools to $AGENT_TOOLS_DIR; continuing update. Re-run update.sh --sync-tools once fixed."
    fi
    check_opt_runner_drift "$BUILD"
    # Brand the served web app and host diagnostics without moving service or data identities.
    mise exec "node@$node_version" -- node scripts/avalon-brand.ts --scope web --scope host --in-place
    # Settings › Get help copies the commit the served web app was built from.
    VITE_AVALON_BUILD_COMMIT="$SHA" mise exec "node@$node_version" -- vp run build:desktop
    [ -f apps/server/dist/bin.mjs ] || { say "the build wrote no apps/server/dist/bin.mjs."; false; }
    for lib in echarts mermaid d3; do
      [ -f "apps/server/dist/visual-lib/$lib.js" ] || { say "the build wrote no apps/server/dist/visual-lib/$lib.js, so visuals would draw without it."; false; }
    done
    # The client the server serves, not the source: packaging copies its own icons over it.
    mise exec "node@$node_version" -- node scripts/avalon-served-brand.ts apps/server/dist/client
    touch apps/server/dist/.built
    trap - ERR
  fi

  if [ -n "$rehearse" ]; then
    if [ "$where" = none ]; then
      say "this company has no lists to move. Nothing stopped."
      AGREE=none AWAY="about a minute"
    else
      movein "$BUILD" "$node_version" "${@:3}" || { say "nothing changed; the server still runs ${PREVIOUS:-nothing}."; exit 1; }
    fi
    printf '%s\n' "${AGREE:=none}" >"$BUILD/.rehearsed.new" && mv -f "$BUILD/.rehearsed.new" "$BUILD/.rehearsed"
    say "nothing changed yet, and nothing stopped. $AGREE is the code for the list above."
    say "to say yes to it, run this. The server is away for ${AWAY:-a few minutes} while it runs:"
    if [ -n "$old_build" ]; then
      say "  sudo $ADOPT --agreed $AGREE${3:+ ${*:3}}"
    else
      say "  $SELF $SHA --agreed $AGREE${3:+ ${*:3}}"
    fi
    exit 0
  fi
  if [ "$(readlink "$CURRENT" 2>/dev/null || true)" != "$selected" ]; then
    say "$CURRENT changed while building. Nothing stopped; check the selected build and run this again."
    exit 1
  fi
  deploy "$SHA" "$BUILD" "$PREVIOUS" "$node_version"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then main "$@"; fi
