#!/usr/bin/env bash
# Updates the Kin server from source. Run as the kin user on the Kin host:
#
#   ~/t3code/ops/kin/host/update.sh <commit>      # the commit the release check passed
#   ~/t3code/ops/kin/host/update.sh --tip         # origin/main's tip, unchecked
#   ~/t3code/ops/kin/host/update.sh --sync-tools  # refresh /var/lib/kin-agent/tools after CLI upgrades
#
# The one update that moves a company's lists into Spaces takes two runs, and a third undoes it:
#
#   ~/t3code/ops/kin/host/update.sh <commit> --rehearse       # builds it and tries the move on a copy; the server stays up
#   ~/t3code/ops/kin/host/update.sh <commit> --agreed <code>  # updates and moves, with the code the rehearsal printed
#   ~/t3code/ops/kin/host/update.sh --back-to <backup> <build>  # the lists and the build from before the move
#
# Fetches the release branch into the clone, builds the commit in its own worktree (~/kin-builds/<sha>): install,
# the server's Kin contract tests, Kin's name on the web app, build, and a check that the web
# app the build serves is named Kin with Kin's icons. Only when all of that passes does it stop
# the server, back up its database, point ~/kin-current at the new build and start it. The
# running build is never touched. If the new build isn't healthy (up, answering, migrated), it
# goes back to the previous build, and to the backup when the new build had migrated the database.
# Keeps the 3 newest builds and the 10 newest update backups, or 3 while the nightly backup is good
# and recent. Refuses, before stopping anything, when a disk lacks room for what it writes. Also
# does the first install.
#
# Sourcing this file defines its functions and runs nothing (scripts/kin-update.test.ts).

KEEP_BUILDS=3
KEEP_BACKUPS=10
# While the nightly backup is good and recent, it covers older databases than these.
KEEP_BACKUPS_BACKED_UP=3
ENV_FILE="$HOME/.config/kin/kin-server.env"
UNIT_DIR="$HOME/.config/systemd/user"
CURRENT="$HOME/kin-current"
BUILDS="$HOME/kin-builds"
DB="$HOME/.t3/userdata/statev2.sqlite"
BACKUP_DIR="${KIN_UPDATE_BACKUPS:-$HOME/kin-update-backups}"
SERVICE_ENV="$HOME/.t3/service.env"
STATE_LOCK="$HOME/.t3/.kin-state.lock"
# What `kin movein --apply` is given, when this update moves the lists too.
MOVE=()
AGENT_TOOLS_DIR="${KIN_AGENT_TOOLS_DIR:-/var/lib/kin-agent/tools}"
AGENT_OPT_DIR="${KIN_AGENT_OPT_DIR:-/opt/kin-agent}"
# Written by backup.sh after each nightly run.
BACKUP_STATUS="$HOME/.t3/userdata/kin-backup-status.json"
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
  local merged="$REPO/ops/kin/host/update.sh"
  if [ -n "${KIN_UPDATE_HANDED_OVER:-}" ] || [ "$(cksum <"$merged")" = "$SELF_SUM" ]; then return 0; fi
  say "the update script changed; running the new one."
  KIN_UPDATE_HANDED_OVER=1 exec bash "$merged" "$@"
}

# The host's local tracking config can still name the old branch after the GitHub rename.
fetch_deploy_ref() {
  local branch=main ref status
  git -C "$REPO" ls-remote --exit-code --heads origin "refs/heads/$branch" >/dev/null || {
    status=$?
    [ "$status" -eq 2 ] || return "$status"
    branch=kin
    say "origin has no main; fetching the old release branch (kin)."
  }
  ref="refs/remotes/origin/$branch"
  git -C "$REPO" fetch origin "+refs/heads/$branch:$ref" || return
  git -C "$REPO" cat-file -e "$ref:ops/kin/host/update.sh" 2>/dev/null || {
    say "origin/$branch does not contain the Avalon Flow updater; refusing to deploy from that branch."
    return 1
  }
  echo "$ref"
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

# `sudo -iu kin` starts no user session, so point systemctl at kin's user manager.
user_bus() {
  export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
  export DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-unix:path=$XDG_RUNTIME_DIR/bus}"
}
# What a stopped server's message tells the owner to run, from any kin shell.
STATUS="XDG_RUNTIME_DIR=/run/user/$(id -u) systemctl --user status kin-server"

# Highest migration id in a build's source: the T3 ones (NNN_Name.ts) and Kin's (KNNN_Name.ts).
build_heads() {
  local t3 kin
  t3="$(ls "$1/apps/server/src/persistence/Migrations" | sed -n 's/^0*\([0-9][0-9]*\)_.*\.ts$/\1/p' | sort -n | tail -n1)"
  kin="$(ls "$1/apps/server/src/kin/persistence/migrations" | sed -n 's/^K0*\([0-9][0-9]*\)_.*\.ts$/\1/p' | sort -n | tail -n1)"
  echo "${t3:-0} ${kin:-0}"
}

# The same two heads as the database records them; 0 for a table that isn't there yet.
db_heads() {
  local t3 kin
  [ -f "$DB" ] || { echo "0 0"; return; }
  t3="$(sqlite3 -readonly "$DB" 'SELECT coalesce(max(migration_id), 0) FROM effect_sql_migrations;' 2>/dev/null || echo 0)"
  kin="$(sqlite3 -readonly "$DB" 'SELECT coalesce(max(migration_id), 0) FROM kin_sql_migrations;' 2>/dev/null || echo 0)"
  echo "${t3:-0} ${kin:-0}"
}

# How many agent turns (wake-ups) and dreams the database shows running; 0 before Kin's tables exist.
running_work() {
  local n=""
  if [ -f "$DB" ]; then
    n="$(sqlite3 -readonly "$DB" "SELECT (SELECT count(*) FROM kin_wakeups WHERE status = 'running') + (SELECT count(*) FROM kin_dream_runs WHERE status = 'running');" 2>/dev/null)" || n=""
  fi
  echo "${n:-0}"
}

# Waits up to TURN_WAIT seconds for running agent turns and dreams to end, saying what it waits for.
wait_for_turns() {
  local running waited=0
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

# A consistent copy of the database before the new build migrates it. Sets BACKUP.
backup_db() {
  BACKUP=""
  [ -f "$DB" ] || return 0
  local stamp
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  mkdir -p "$BACKUP_DIR"
  BACKUP="$BACKUP_DIR/statev2-$stamp-${1:0:12}.sqlite"
  (umask 077 && sqlite3 -readonly "$DB" ".backup '$BACKUP'") || { say "couldn't back up $DB to $BACKUP."; return 1; }
  [ "$(sqlite3 -readonly "$BACKUP" 'PRAGMA quick_check;')" = ok ] || { say "the backup $BACKUP failed its integrity check."; return 1; }
  say "backed up the database to $BACKUP."
}

# Lists that no Space holds yet. A build that shows only Spaces would start without them.
lists_to_move() {
  [ -f "$DB" ] && [ "$(sqlite3 -readonly "$DB" 'SELECT EXISTS (SELECT 1 FROM kin_records);' 2>/dev/null)" = 1 ] &&
    [ "$(sqlite3 -readonly "$DB" 'SELECT EXISTS (SELECT 1 FROM kin_engine_movein);' 2>/dev/null)" != 1 ]
}

# movein <build> <node version> [args]: that build's `kin movein` on this host's data. Prints what it
# says without its steps for doing this by hand, and sets AGREE to the code it asks for.
movein() {
  local build="$1" node_version="$2" said status=0
  shift 2
  said="$(KIN_ENABLED=true T3CODE_HOME="$HOME/.t3" mise exec "node@$node_version" -- \
    node "$build/apps/server/dist/bin.mjs" kin movein "$@")" || status=$?
  AGREE="$(printf '%s\n' "$said" | sed -n 's/^To do it: .*--agreed \([0-9a-f]*\).*/\1/p')"
  printf '%s\n' "$said" | sed -e '/^To do it: /d' -e '/^To go back to it/,/^Step 2 matters/d'
  return "$status"
}

# Moves the lists with the server stopped: all of them, or nothing changes. The move takes its own
# copy first, under a name prune_backups leaves alone. Sets BACKUP.
move_lists() {
  local sha="$1" build="$2" node_version="$3"
  mkdir -p "$BACKUP_DIR"
  BACKUP="$BACKUP_DIR/before-spaces-$(date -u +%Y%m%dT%H%M%SZ)-${sha:0:12}.sqlite"
  movein "$build" "$node_version" --apply "${MOVE[@]}" --backup "$BACKUP" || ! lists_to_move || {
    rm -f "$BACKUP" "$BACKUP.partial"
    return 1
  }
  [ ! -f "$BACKUP" ] || return 0
  # A run that was cut off had moved them already, so its copy is the one to go back to.
  BACKUP="$(ls -1 "$BACKUP_DIR"/before-spaces-*.sqlite 2>/dev/null | tail -n1)"
  [ -n "$BACKUP" ] || backup_db "$sha"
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
    ${1:+"$BUILDS|$1|the new build"})
  for mount in "${!need[@]}"; do
    free="$(disk_of "$mount")"
    free="${free#* }"
    if [ "$free" -lt $((need[$mount] + SPACE_HEADROOM)) ]; then
      echo "$mount has $(numfmt --to=iec "$free") free, and the update needs $(numfmt --to=iec $((need[$mount] + SPACE_HEADROOM))) there (${what[$mount]}, and $(numfmt --to=iec "$SPACE_HEADROOM") to spare)"
      return
    fi
  done
}

# Kin's temp folder on the main disk: service.env's TMPDIR when it names one (kin-server.env, read
# after it, repeats it so the host's choice stands), else ~/.cache/kin-tmp. Keep in step with setup.sh.
kin_tmpdir() {
  local dir=""
  if [ -f "$SERVICE_ENV" ]; then dir="$(sed -n 's/^ *\(export \)\{0,1\}TMPDIR=["'\'']\{0,1\}\(\/[^"'\'']*\).*/\2/p' "$SERVICE_ENV" | tail -n1)"; fi
  echo "${dir:-$HOME/.cache/kin-tmp}"
}

server_url() {
  local port=""
  if [ -f "$SERVICE_ENV" ]; then port="$(sed -n 's/^ *\(export \)\{0,1\}T3CODE_PORT=["'\'']\{0,1\}\([0-9]*\).*/\2/p' "$SERVICE_ENV" | tail -n1)"; fi
  echo "http://127.0.0.1:${port:-3773}"
}

wait_for_answer() {
  local url="$1" waited=0
  until curl -sS -o /dev/null --max-time 5 "$url/" 2>/dev/null; do
    [ "$waited" -lt "$ANSWER_TIMEOUT" ] || return 1
    sleep 5
    waited=$((waited + 5))
  done
}

service_problem() {
  local state restarts
  # systemctl show prints properties in its own order, so read them one at a time.
  state="$(systemctl --user show -P ActiveState kin-server)"
  restarts="$(systemctl --user show -P NRestarts kin-server)"
  if [ "$state" != active ] || [ "$restarts" != 0 ]; then
    echo "it didn't stay up (ActiveState=$state NRestarts=$restarts)"
  fi
}

fence_version() {
  sed -n 's/^FENCE_VERSION=\([1-9][0-9]*\)$/\1/p' "$1" 2>/dev/null || true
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
  if [ "${got% *}" -lt "${want% *}" ] || [ "${got#* }" -lt "${want#* }" ]; then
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
# $DB.failed-<sha>. Every step is checked: on failure it puts back what it moved and returns 1.
# Sets MIGRATED to where the migrated database is afterwards.
restore_db() {
  local sha="$1" kept="$DB.failed-${1:0:12}" tmp="$DB.restoring" ext moved=()
  MIGRATED="$DB"
  rm -f "$tmp" "$tmp-wal" "$tmp-shm"
  # Copied and checked beside the database first, so a failed copy changes nothing.
  if [ ! -s "$BACKUP" ] || ! cp -p "$BACKUP" "$tmp" ||
    [ "$(wc -c <"$tmp")" != "$(wc -c <"$BACKUP")" ] ||
    [ "$(sqlite3 -readonly "$tmp" 'SELECT 1 FROM kin_sql_migrations LIMIT 1;' 2>/dev/null)" != 1 ] ||
    [ "$(sqlite3 -readonly "$tmp" 'PRAGMA quick_check;' 2>/dev/null)" != ok ]; then
    rm -f "$tmp" "$tmp-wal" "$tmp-shm"
    say "couldn't copy $BACKUP to $tmp intact, so the database was left as $sha migrated it."
    return 1
  fi
  rm -f "$tmp-wal" "$tmp-shm"
  # The migrated database's -wal and -shm go with it: a stale WAL beside the restored file would be replayed into it.
  for ext in "" -wal -shm; do
    [ -e "$DB$ext" ] || continue
    if mv -f "$DB$ext" "$kept$ext"; then moved+=("$ext"); else
      put_back "$kept" ${moved[@]+"${moved[@]}"}
      rm -f "$tmp"
      say "couldn't move $DB$ext aside."
      return 1
    fi
  done
  if ! mv -f "$tmp" "$DB"; then
    put_back "$kept" ${moved[@]+"${moved[@]}"}
    say "couldn't rename $tmp to $DB."
    return 1
  fi
  MIGRATED="$kept"
  say "restored the database from $BACKUP; the one $sha migrated is kept as $kept."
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
    if [ "$dir" = "$build" ] || [ "$dir" = "$previous" ]; then continue; fi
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
    "KIN_ENABLED=true" \
    "PATH=$HOME/.local/bin:$HOME/.local/share/mise/shims:/usr/local/bin:/usr/bin:/bin" \
    "KIN_REPO=$REPO" \
    "KIN_CHECKOUT=$CURRENT" \
    "KIN_NODE_VERSION=$1" \
    "TMPDIR=$(kin_tmpdir)" \
    ${2:+"KIN_BUILD_COMMIT=$2"} >"$tmp" || ! chmod 600 "$tmp" || ! mv -f "$tmp" "$ENV_FILE"; then
    rm -f "$tmp"
    return 1
  fi
}

install_units() {
  local unit
  mkdir -p "$UNIT_DIR" || return 1
  for unit in kin-server.service kin-litestream.service kin-backup.service kin-backup.timer kin-temp-clean.service kin-temp-clean.timer; do
    # A build from before a unit existed leaves that unit as it is.
    [ -f "$1/ops/kin/host/$unit" ] || continue
    cmp -s "$1/ops/kin/host/$unit" "$UNIT_DIR/$unit" ||
      install -m 0644 "$1/ops/kin/host/$unit" "$UNIT_DIR/$unit" || return 1
  done
  # The `kin` command that exports and the docs tell the owner to run. setup.sh installs it too;
  # a host set up before it existed gets it here.
  [ -f "$1/ops/kin/host/kin" ] || return 0
  mkdir -p "$HOME/.local/bin" || return 1
  cmp -s "$1/ops/kin/host/kin" "$HOME/.local/bin/kin" ||
    install -m 0755 "$1/ops/kin/host/kin" "$HOME/.local/bin/kin" || return 1
}

agent_tools_stamp() {
  local dir="$1"
  if find "$dir" -maxdepth 0 -printf '' >/dev/null 2>&1; then
    find "$dir" -printf '%P\t%y\t%s\t%T@\t%m\t%l\n' 2>/dev/null | LC_ALL=C sort | cksum
  else
    find "$dir" -print0 2>/dev/null | LC_ALL=C sort -z | xargs -0 stat -f '%N %HT %z %m %p %Y' 2>/dev/null | cksum
  fi
}

# Copies kin's local toolchains (mise installs, Claude CLI, kin-tools, fonts) as kin into
# /var/lib/kin-agent/tools (2750 kin:kin-agent, mounted read-only into kin-agent@.service)
# so root never resolves or bind-mounts paths under ~kin. Skips cleanly when the fence
# tools folder does not exist yet or a tree has not changed since the last sync.
sync_agent_tools() {
  [ -d "$AGENT_TOOLS_DIR" ] && [ ! -L "$AGENT_TOOLS_DIR" ] && [ -w "$AGENT_TOOLS_DIR" ] || return 0
  (
    # Inherit the tools folder's setgid group (kin-agent) without calling chmod on parent
    # dirs (which would clear S_ISGID for non-members on Linux).
    umask 027
    local src rel dst parent stage old stamp stamp_file
    local cp_args=(-RP --preserve=mode,timestamps)
    cp --version >/dev/null 2>&1 || cp_args=(-RP)
    for pair in \
      "$HOME/.local/share/mise/installs|mise/installs" \
      "$HOME/.local/share/claude|claude" \
      "$HOME/.t3/kin-tools|kin-tools" \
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

# Notifies kin when the root-owned runner copy at /opt/kin-agent lags behind the new build.
check_opt_runner_drift() {
  local build="$1" file
  [ -d "$AGENT_OPT_DIR" ] && [ -f "$build/ops/kin/agent/runner.ts" ] || return 0
  for file in runner.ts client.ts protocol.ts credentialProxy.ts internetRule.ts providers.ts inside.sh selftest.sh package.json package-lock.json; do
    [ -f "$build/ops/kin/agent/$file" ] || continue
    if [ ! -f "$AGENT_OPT_DIR/$file" ] || ! cmp -s "$build/ops/kin/agent/$file" "$AGENT_OPT_DIR/$file"; then
      say "agent runner files changed ($file); update the root-owned copy with: sudo git -C /root/kin-ops pull --ff-only && sudo /root/kin-ops/ops/kin/host/setup.sh"
      return 0
    fi
  done
}

stop_server() {
  local state pid
  if ! systemctl --user stop kin-server; then
    # On first installation the unit may not exist yet. A bus error is not proof of absence.
    [ "${1:-}" = first-install ] && [ "$(systemctl --user show -P LoadState kin-server)" = not-found ] || return 1
    [ "$(systemctl --user show -P ActiveState kin-server)" = inactive ]
    return
  fi
  state="$(systemctl --user show -P ActiveState kin-server)" || return 1
  pid="$(systemctl --user show -P MainPID kin-server)" || return 1
  [ "$pid" = 0 ] || return 1
  case "$state" in
    inactive)
      # Rollback also clears the start limit a crash-looping build may have hit.
      if [ "${1:-}" = rollback ]; then systemctl --user reset-failed kin-server 2>/dev/null || true; fi ;;
    failed) systemctl --user reset-failed kin-server ;;
    *) return 1 ;;
  esac
}

# Stops kin-litestream before a database swap/rollback and verifies it is no longer running or activating.
LITESTREAM_WAS_ACTIVE=""
stop_litestream_if_active() {
  LITESTREAM_WAS_ACTIVE=""
  local state=""
  state="$(systemctl --user show -P ActiveState kin-litestream 2>/dev/null || true)"
  if [ "$state" = "active" ] || [ "$state" = "activating" ] || [ "$state" = "reloading" ] ||
    systemctl --user is-active --quiet kin-litestream 2>/dev/null ||
    systemctl --user is-enabled --quiet kin-litestream 2>/dev/null; then
    LITESTREAM_WAS_ACTIVE=1
  fi
  # Always stop if active, activating (crash-looping), enabled, or installed; never swallow stop failures.
  if [ -n "$LITESTREAM_WAS_ACTIVE" ] || [ "$state" = "deactivating" ] ||
    systemctl --user cat kin-litestream >/dev/null 2>&1; then
    if ! systemctl --user stop kin-litestream; then
      say "couldn't stop kin-litestream before restoring the database."
      return 1
    fi
    state="$(systemctl --user show -P ActiveState kin-litestream 2>/dev/null || true)"
    if systemctl --user is-active --quiet kin-litestream 2>/dev/null ||
      [ "$state" = "active" ] || [ "$state" = "activating" ] || [ "$state" = "reloading" ] || [ "$state" = "deactivating" ]; then
      say "kin-litestream is still ${state:-active} after stop; refusing to restore the database."
      return 1
    fi
  fi
}
restart_litestream_if_needed() {
  if [ -n "$LITESTREAM_WAS_ACTIVE" ]; then
    systemctl --user start kin-litestream 2>/dev/null ||
      say "warning: couldn't restart kin-litestream; check systemctl --user status kin-litestream."
    LITESTREAM_WAS_ACTIVE=""
  fi
}

# Back to the previous build's env file, units and link after a failure. Returns 1 if any step fails.
restore_previous() {
  local previous="$1" ok=0
  if [ -f "$ENV_FILE.prev" ]; then mv -f "$ENV_FILE.prev" "$ENV_FILE" || ok=1; fi
  install_units "$previous" || ok=1
  switch_to "$previous" || ok=1
  systemctl --user daemon-reload || ok=1
  return "$ok"
}

# Non-blocking exclusive lock shared by update.sh and restore.sh so state swaps never overlap.
acquire_state_lock() {
  local lock="${1:-$STATE_LOCK}"
  command -v flock >/dev/null 2>&1 || return 0
  mkdir -p "$(dirname "$lock")" || return 1
  exec 8>>"$lock" || return 1
  flock -n 8
}

node_version_of() {
  sed -n '/"engines"/,/}/s/.*"node": *"\([^"]*\)".*/\1/p' "$1/package.json" | head -n1
}

# back_to <backup> <build>: undoes the move to Spaces. Everything written since is lost to the app;
# the database that had it is kept beside the restored one.
back_to() {
  local backup="${1:-}" build="${2:-}" running problem
  build="${build%/}"
  running="$(readlink "$CURRENT" 2>/dev/null || true)"
  if [ ! -s "$backup" ] || [ ! -f "$build/apps/server/dist/bin.mjs" ]; then
    say "name the backup and the build to go back to, as the update printed them: update.sh --back-to <backup> <build>. Nothing changed."
    return 1
  fi
  if ! acquire_state_lock; then
    say "another update or restore is already running ($STATE_LOCK). Nothing changed."
    return 1
  fi
  BACKUP="$backup"
  if ! stop_server rollback; then
    say "could not verify kin-server stopped, so nothing was restored. See $STATUS."
    return 1
  fi
  if ! stop_litestream_if_active || ! restore_db "$(basename "${running:-unknown}")"; then
    systemctl --user start kin-server || true
    restart_litestream_if_needed
    say "nothing was restored; the server runs ${running:-nothing} again."
    return 1
  fi
  if ! { write_env_file "$(node_version_of "$build")" "$(basename "$build")" && install_units "$build" && switch_to "$build" &&
    systemctl --user daemon-reload && systemctl --user restart kin-server; }; then
    say "the database is restored, but $build couldn't be started. See $STATUS."
    return 1
  fi
  rm -f "$ENV_FILE.prev"
  restart_litestream_if_needed
  problem="$(health "$build")"
  if [ -n "$problem" ]; then
    say "the database is restored and $build was started, but it is not healthy: $problem. See $STATUS."
    return 1
  fi
  say "back on $build with the database from before the move, healthy. What was written since is in $MIGRATED."
}

# From a finished build to a running one: stop, back up, switch, start, check, and go back on failure.
# Every way out ends with one update.sh: line saying what runs now.
deploy() {
  local sha="$1" build="$2" previous="$3" node_version="$4" before problem
  local has_previous=""
  if [ -n "$previous" ] && [ "$previous" != "$build" ] && [ -f "$previous/apps/server/dist/bin.mjs" ]; then has_previous=1; fi
  if ! acquire_state_lock; then
    say "another update or restore is already running ($STATE_LOCK). Nothing changed; the server still runs ${previous:-nothing}."
    return 1
  fi
  before="$(db_heads)"
  problem="$(space_short)"
  if [ -n "$problem" ]; then
    say "not enough disk space: $problem. Nothing changed; the server still runs ${previous:-nothing}."
    return 1
  fi
  wait_for_turns
  # Stopped first, so the backup holds every write the previous build made.
  if ! stop_server "${previous:-first-install}"; then
    problem="could not verify kin-server stopped. No backup or switch attempted."
    if [ -z "$has_previous" ]; then
      say "$problem No previous build to start. See $STATUS."
    elif systemctl --user start kin-server && wait_for_answer "$(server_url)"; then
      say "$problem The previous build is running and answering."
    else
      say "$problem Could not confirm the previous build is running. See $STATUS."
    fi
    return 1
  fi
  if ! { if [ "${#MOVE[@]}" -gt 0 ]; then move_lists "$sha" "$build" "$node_version"; else backup_db "$sha"; fi; }; then
    systemctl --user start kin-server || true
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
      say "couldn't put the database back either; kin-server is stopped. Good copy from before the move: $BACKUP."
    elif [ -z "$has_previous" ]; then
      rm -f "$CURRENT"
      say "no previous build; kin-server is stopped."
    elif restore_previous "$previous" && systemctl --user start kin-server; then
      say "the server runs $previous again."
    else
      say "couldn't put $previous back; kin-server is stopped. See $STATUS."
    fi
    restart_litestream_if_needed
    return 1
  fi
  systemctl --user restart kin-server || true
  problem="$(health "$build")"
  if [ -z "$problem" ]; then
    rm -f "$ENV_FILE.prev"
    say "running $sha, healthy: up, answering, migrations at $(db_heads | sed 's/ /\/K/'). Previous build: ${previous:-none}."
    systemctl --user enable --now kin-temp-clean.timer 2>/dev/null ||
      say "couldn't turn on the hourly temp clean; see systemctl --user status kin-temp-clean.timer."
    prune_builds "$build" "$previous"
    prune_backups
    if [ "${#MOVE[@]}" -gt 0 ]; then
      # Older ones are from runs that were cut off, or from before a --back-to: this one holds all they do.
      ls -1 "$BACKUP_DIR"/before-spaces-*.sqlite* | while IFS= read -r dir; do [ "$dir" = "$BACKUP" ] || rm -f "$dir"; done
      say "the lists are in Spaces. To go back to how it was, without anything written from now on: $SELF --back-to $BACKUP ${previous:-<build>}"
    fi
    if [ -n "$has_previous" ] && [ "$(fence_version "$previous/ops/kin/host/fence-version")" != "$(fence_version "$build/ops/kin/host/fence-version")" ]; then
      say "sandbox version changed. $sha is running; as root, update /root/kin-ops to $sha and rerun /root/kin-ops/ops/kin/host/setup.sh."
      return 42
    fi
    return 0
  fi

  say "$sha is not healthy: $problem."
  touch "$build/.failed" || true
  if ! stop_server rollback; then
    say "ROLLBACK STOPPED: could not verify kin-server stopped. Left $build and $DB in place. Check systemctl --user status kin-server before recovery. Backup: ${BACKUP:-none}."
    return 1
  fi
  if [ -z "$has_previous" ]; then
    # First install: nothing to go back to. Stop the crash loop so a rerun rebuilds.
    rm -f "$CURRENT"
    say "no previous build; kin-server is stopped. $build is kept for inspection."
    return 1
  fi
  # The previous build goes back with its own Node version, and its own schema when this one migrated.
  if [ -n "$BACKUP" ] && { [ "${#MOVE[@]}" -gt 0 ] || [ "$(db_heads)" != "$before" ]; }; then
    MIGRATED="$DB"
    if ! stop_litestream_if_active || ! restore_db "$sha"; then
      # Down with its data intact beats up and empty: never start on a database we couldn't restore.
      # No link either, so a reboot can't start the previous build on the migrated database.
      restore_previous "$previous" || true
      rm -f "$CURRENT"
      say "ROLLBACK STOPPED: kin-server is NOT running and its data is intact. Good copy from before the update: $BACKUP. Database $sha migrated: $MIGRATED. Free disk space, then run: bash -c 'source \"\$1\" && user_bus && stop_server && stop_litestream_if_active && BACKUP=\"\$2\" && restore_db \"\$3\" && switch_to \"\$4\" && systemctl --user start kin-server && { ! systemctl --user is-enabled --quiet kin-litestream 2>/dev/null || systemctl --user start kin-litestream; }' _ '$SELF' '$BACKUP' '$sha' '$previous'"
      return 1
    fi
  fi
  local stopped_note=""
  [ -n "$LITESTREAM_WAS_ACTIVE" ] && stopped_note=" (kin-litestream is stopped too)"
  if ! restore_previous "$previous"; then
    say "rollback to $previous failed; kin-server is stopped${stopped_note}. See $STATUS."
    return 1
  fi
  if ! systemctl --user restart kin-server; then
    say "rollback restart failed; kin-server is stopped${stopped_note}. See $STATUS."
    return 1
  fi
  restart_litestream_if_needed
  say "rolled back to $previous. $build is kept for inspection until the next good update."
  return 1
}

main() {
  set -euo pipefail
  [ "$(id -un)" = kin ] || { say "run this as kin, not $(id -un)."; exit 1; }
  if [ "${1:-}" = "--sync-tools" ]; then
    sync_agent_tools
    say "synced agent tools to $AGENT_TOOLS_DIR."
    exit 0
  fi
  user_bus
  if [ "${1:-}" = "--back-to" ]; then
    back_to "${@:2}"
    exit
  fi

  # Read only KIN_REPO: sourcing the file would replace this shell's PATH with the unit's.
  local KIN_REPO=""
  if [ -f "$ENV_FILE" ]; then KIN_REPO="$(sed -n 's/^KIN_REPO=//p' "$ENV_FILE" | tail -n1)"; fi
  REPO="${KIN_REPO:-$HOME/t3code}"
  # The build (install, compile, cc) and its tests write here, not to a small /tmp.
  TMPDIR="$(kin_tmpdir)"
  export TMPDIR
  mkdir -p "$TMPDIR"
  if [ -O "$TMPDIR" ]; then chmod 700 "$TMPDIR"; fi

  case "$(git -C "$REPO" branch --show-current)" in
    main|kin) ;;
    *) say "$REPO is not on the release branch (main, formerly kin)."; exit 1 ;;
  esac
  [ -f "$REPO/.env" ] || { say "$REPO/.env is missing (cp .env.example .env)."; exit 1; }

  DEPLOY_REF="$(fetch_deploy_ref)"
  SHA="$(deploy_target "${1:-}")"
  # An older commit than the clone's leaves the clone as it is; the build is a worktree at $SHA.
  git -C "$REPO" merge --ff-only "$SHA"
  hand_over "$@"
  # The memory repo's memory-check fetches its pin from GitHub, so only a pushed commit is offered.
  PUBLISHED="$SHA"
  git -C "$REPO" merge-base --is-ancestor "$SHA" "$DEPLOY_REF" || PUBLISHED=""
  BUILD="$BUILDS/$SHA"
  PREVIOUS="$(readlink "$CURRENT" 2>/dev/null || true)"

  local rehearse=""
  case "${2:-}" in
    "")
      if git -C "$REPO" cat-file -e "$SHA:apps/server/src/kin/spaceEngine/movein/command.ts" 2>/dev/null && lists_to_move; then
        say "this version keeps your lists in Spaces, and they haven't moved yet. Nothing changed. Try the move first, while the server stays up: update.sh $SHA --rehearse"
        exit 1
      fi ;;
    --rehearse) rehearse=1 ;;
    --agreed)
      [ -n "${3:-}" ] || { say "add the code the rehearsal printed: update.sh $SHA --agreed <code>."; exit 1; }
      MOVE=("${@:2}") ;;
    *) say "unknown option $2."; exit 1 ;;
  esac

  if [ "$PREVIOUS" = "$BUILD" ] && [ -f "$BUILD/apps/server/dist/bin.mjs" ]; then
    say "already running $SHA."
    exit 0
  fi

  local node_version
  if [ -n "${2:-}" ] && [ -f "$BUILD/apps/server/dist/.built" ] && [ ! -e "$BUILD/.failed" ]; then
    say "using the build of $SHA that is here already."
    node_version="$(node_version_of "$BUILD")"
  else
    # A build is about the size of the one running now.
    local short
    short="$(space_short "$( [ -d "$PREVIOUS" ] && du -sb "$PREVIOUS/" | cut -f1 || echo 0)")"
    if [ -n "$short" ]; then
      say "not enough disk space: $short. Nothing changed; the server still runs ${PREVIOUS:-nothing}."
      exit 1
    fi
    mkdir -p "$BUILDS"
    if [ -e "$BUILD" ]; then git -C "$REPO" worktree remove --force "$BUILD" 2>/dev/null || rm -rf "$BUILD"; fi
    git -C "$REPO" worktree prune
    git -C "$REPO" worktree add --detach "$BUILD" "$SHA"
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
    (cd apps/server && mise exec "node@$node_version" -- vp test run kin-contract)
    if ! sync_agent_tools; then
      say "warning: could not sync agent tools to $AGENT_TOOLS_DIR; continuing update. Re-run update.sh --sync-tools once fixed."
    fi
    check_opt_runner_drift "$BUILD"
    # Brand the served web app and host diagnostics without moving service or data identities.
    mise exec "node@$node_version" -- node scripts/kin-brand.ts --scope web --scope host --in-place
    # Settings › Get help copies the commit the served web app was built from.
    VITE_KIN_BUILD_COMMIT="$SHA" mise exec "node@$node_version" -- vp run build:desktop
    [ -f apps/server/dist/bin.mjs ] || { say "the build wrote no apps/server/dist/bin.mjs."; false; }
    for lib in echarts mermaid d3; do
      [ -f "apps/server/dist/visual-lib/$lib.js" ] || { say "the build wrote no apps/server/dist/visual-lib/$lib.js, so visuals would draw without it."; false; }
    done
    # The client the server serves, not the source: packaging copies its own icons over it.
    mise exec "node@$node_version" -- node scripts/kin-served-brand.ts apps/server/dist/client
    touch apps/server/dist/.built
    trap - ERR
  fi

  if [ -n "$rehearse" ]; then
    movein "$BUILD" "$node_version" "${@:3}" || { say "nothing changed; the server still runs ${PREVIOUS:-nothing}."; exit 1; }
    say "nothing changed yet. When the list above is fine, this updates and moves in one go, and the server is away for about a minute: update.sh $SHA --agreed ${AGREE:-none}${3:+ ${*:3}}"
    exit 0
  fi
  deploy "$SHA" "$BUILD" "$PREVIOUS" "$node_version"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then main "$@"; fi
