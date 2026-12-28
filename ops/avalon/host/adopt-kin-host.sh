#!/usr/bin/env bash
# Moves a host set up while Avalon was named Kin onto today's names and its lists into Spaces, once, in
# one stop. Run as root from the root-owned clone, checked out at LAST_TO_MOVE in update.sh:
#
#   sudo /root/avalon-ops/ops/avalon/host/adopt-kin-host.sh --rehearse         builds the release and tries
#                                                       the move on a copy, beside the running server
#   sudo /root/avalon-ops/ops/avalon/host/adopt-kin-host.sh --agreed <code>    does it, with the code the
#                                                       rehearsal printed
#   sudo /root/avalon-ops/ops/avalon/host/adopt-kin-host.sh --finish           days later, cleans up
#
# --agreed installs what it can while the server still runs. Then it stops the server, copies the
# sandboxed agents' files, moves the files update.sh and the units look for, and runs update.sh, which
# moves the lists and starts the new build, or starts the old build again on the untouched lists. Keeps
# the `kin` account, ~/.t3 and the build that runs now. Cut off anywhere, the same command goes on from
# there. The old settings, builds and agent sandbox stay for going back, until --finish.
set -euo pipefail

ACCOUNT=kin
OLD_AGENT=/var/lib/kin-agent
NEW_AGENT=/var/lib/avalon-agent
LOCK=/run/adopt-kin-host.lock
LOG=/root/adopt-kin-host.log
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# For fast_forward and SPACE_HEADROOM. It defines its functions and runs nothing.
# shellcheck source=ops/avalon/host/update.sh
source "$SCRIPT_DIR/update.sh"

say() { echo "adopt-kin-host.sh: $*" >&2; }
die() { say "$*"; exit 1; }

# Adds AVALON_X beside each KIN_X in an environment file. The old build still reads KIN_X.
add_names() {
  local file lines line fcm
  [ -f "$1" ] || return 0
  # Only the installed default moved with .config/kin. Also repair a previously adopted service.env.
  fcm="s|^([[:space:]]*(export[[:space:]]+)?AVALON_FCM_SERVICE_ACCOUNT_FILE=[\"']?/home/kin/\.config/)kin(/fcm-service-account\.json[\"']?[[:space:]]*)$|\1avalon\3|"
  lines="$(sed -nE 's/^[[:space:]]*(export[[:space:]]+)?KIN_([A-Za-z0-9_]*=.*)$/AVALON_\2/p' "$1" | sed -E "$fcm")"
  [ -n "$lines" ] || [ -n "$(sed -nE "${fcm}p" "$1")" ] || return 0
  # Beside it first: a value cut short by a full disk would pass for the real one on the next run.
  file="$(readlink -f "$1")"
  cp -p "$file" "$file.new"
  sed -E "$fcm" "$file" >"$file.new"
  if [ -n "$(tail -c1 "$file.new")" ]; then echo >>"$file.new"; fi
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    grep -Eq "^[[:space:]]*(export[[:space:]]+)?${line%%=*}=" "$file.new" || printf '%s\n' "$line" >>"$file.new"
  done <<<"$lines"
  mv -T "$file.new" "$file"
}

# repo_home: where the account's clone is.
repo_home() {
  local named
  named="$(sed -n 's/^\(KIN\|AVALON\)_REPO=//p' "$HOME/.config/kin/kin-server.env" "$HOME/.config/avalon/avalon-server.env" 2>/dev/null | tail -n1)" || true
  echo "${named:-$HOME/t3code}"
}

# The renamed build that runs here, or nothing while it is still the one from before.
renamed_home() {
  local build
  build="$(readlink "$HOME/avalon-current" 2>/dev/null)" || return 0
  if [[ "$build" == */avalon-builds/* ]]; then basename "$build"; fi
}

# The account's clone, at the release and on today's branch. The server runs from its build, not from here.
adopt_clone() {
  REPO="$(repo_home)"
  git -C "$REPO" merge-base --is-ancestor "$1" refs/remotes/origin/main 2>/dev/null || git -C "$REPO" fetch -q origin "+refs/heads/main:refs/remotes/origin/main"
  case "$(git -C "$REPO" branch --show-current)" in
    main) ;;
    kin) git -C "$REPO" branch -M kin main ;;
    *) die "$REPO isn't on its main branch. Nothing changed. Put it there with: git -C $REPO switch main. Then run this again." ;;
  esac
  if git -C "$REPO" merge-base --is-ancestor HEAD "$1" || git -C "$REPO" merge-base --is-ancestor "$1" HEAD; then
    fast_forward "$1"
    return
  fi
  # update-kin-host.sh left the clone on an urgent fix's branch. Pushed, so leaving it loses nothing.
  [ -n "$(git -C "$REPO" branch -r --contains HEAD)" ] ||
    die "$REPO has commits that aren't on origin. Nothing changed. Push them to a branch of their own, then run this again."
  say "this host runs an urgent fix ($(git -C "$REPO" rev-parse --short=12 HEAD)) from its own branch. Check that ${1:0:12} has that fix too."
  fast_forward "$1" reset -q --keep
}

# run_update [args]: the release's own update.sh, from the account's clone.
run_update() { AVALON_ADOPTING=1 bash "$(repo_home)/ops/avalon/host/update.sh" "$@"; }

# $1: the release. $2: the code the owner typed.
same_code() { [ "$(cat "$HOME/avalon-builds/$1/.rehearsed" 2>/dev/null)" = "$2" ]; }

# Everything that can say no while the server still runs.
check_home() {
  local build="$HOME/avalon-builds/$1" repo short
  repo="$(repo_home)"
  if [ ! -f "$build/apps/server/dist/.built" ] || [ ! -s "$build/.rehearsed" ]; then
    die "this release wasn't rehearsed here yet. Nothing changed. Run this first, it stops nothing: adopt-kin-host.sh --rehearse"
  fi
  same_code "$1" "$2" || die "$2 isn't the code the last rehearsal printed. Nothing changed."
  # shellcheck source=/dev/null
  short="$(source "$repo/ops/avalon/host/update.sh"; REPO="$repo"; space_short)"
  [ -z "$short" ] || die "not enough disk space: $short. Nothing changed."
  renames look
  hold_old_lock
}

# Moves the old names' files. [look]: only looks for two of the same, which has to be known before the
# server stops.
renames() {
  cd "$HOME"
  move() {
    [ -e "$1" ] || [ -L "$1" ] || return 0
    if [ -e "$2" ] || [ -L "$2" ]; then die "both ~/$1 and ~/$2 exist; remove the wrong one, then run this again."; fi
    if [ -n "${3:-}" ]; then return; fi
    mkdir -p "$(dirname "$2")"
    mv -T "$1" "$2"
  }
  move .config/kin .config/avalon "$@"
  move .config/avalon/kin-server.env .config/avalon/avalon-server.env "$@"
  move kin-current avalon-current "$@"
  move kin-update-backups avalon-update-backups "$@"
  move .t3/userdata/kin-backup-status.json .t3/userdata/avalon-backup-status.json "$@"
  if [ ! -L .t3/kin-tools ]; then move .t3/kin-tools .t3/avalon-tools "$@"; fi
}

# The old update.sh and restore.sh hold this while they swap the data.
hold_old_lock() {
  [ -e "$HOME/.t3/.kin-state.lock" ] || return 0
  exec 8>>"$HOME/.t3/.kin-state.lock"
  flock -n 8 || die "an update or restore is running (.kin-state.lock is held)."
}

gone() { [ "$(systemctl --user show -P MainPID "$1")" = 0 ] || die "$1 is still running."; }

# Stops everything, under the old names or, after a cut or going back, today's. Only stops: until
# rename_home, a reboot brings it all back.
stop_home() {
  local repo
  stop() {
    systemctl --user cat "$1" >/dev/null 2>&1 || return 0
    systemctl --user stop "$1" || die "couldn't stop $1."
  }
  hold_old_lock
  # The backup first, once nothing can start one: it can take long, and the server stays up meanwhile.
  stop kin-backup.timer
  gone kin-backup
  repo="$(repo_home)"
  # shellcheck source=/dev/null
  (source "$repo/ops/avalon/host/update.sh"; wait_for_turns)
  stop kin-temp-clean.timer
  stop kin-litestream.service
  stop avalon-litestream.service
  stop kin-server.service
  stop avalon-server.service
  gone kin-server
  gone kin-litestream
  gone avalon-server
}

# What the account does in its own home, so root never follows a link it planted.
rename_home() {
  local unit file repo node dest item
  hold_old_lock
  for unit in kin-server kin-litestream kin-backup; do gone "$unit"; done
  renames
  repo="$(repo_home)"
  if [ -d .t3/avalon-tools ] && [ ! -L .t3/kin-tools ]; then ln -s avalon-tools .t3/kin-tools; fi
  add_names .t3/service.env
  add_names .config/avalon/backup.env
  # backup.sh prunes by this name.
  if [ -f .config/avalon/backup.env ]; then
    dest="$(sed -n 's/^[[:space:]]*\(export[[:space:]]\{1,\}\)\{0,1\}AVALON_BACKUP_DEST=//p' .config/avalon/backup.env | tail -n1)"
    dest="${dest%[\"\']}"; dest="${dest#[\"\']}"
    if [ -n "$dest" ] && [[ "$dest" != sftp:* ]] && [ ! -d "$dest" ]; then
      say "$dest isn't mounted: rename its kin-<date> folders to avalon-<date> yourself, or they are never pruned."
    fi
    for item in "$dest"/kin-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*; do
      if [ -e "$item" ]; then mv -nT "$item" "$dest/avalon-${item##*/kin-}"; fi
    done
  fi
  # setup.sh rewrites this file and keeps the build's commit.
  file=.config/avalon/avalon-server.env
  if [ -f "$file" ]; then sed -i 's/^KIN_/AVALON_/' "$file"; fi
  node="$(sed -n 's/^AVALON_NODE_VERSION=//p' "$file" 2>/dev/null | tail -n1)" || true
  mkdir -p .config/systemd/user/avalon-server.service.d
  printf '%s\n' "# For the build from before the rename; later builds don't read these." "[Service]" \
    "Environment=KIN_ENABLED=true" "Environment=\"KIN_REPO=$repo\"" "Environment=\"KIN_CHECKOUT=%h/avalon-current\"" \
    "Environment=KIN_NODE_VERSION=$node" >.config/systemd/user/avalon-server.service.d/kin.conf
  for unit in kin-backup.timer kin-temp-clean.timer kin-litestream.service kin-server.service; do
    if systemctl --user cat "$unit" >/dev/null 2>&1; then systemctl --user disable "$unit"; fi
  done
  rm -f .config/systemd/user/kin-{server,litestream,backup,temp-clean}.{service,timer} .local/bin/kin
  systemctl --user daemon-reload
}

# Until a file has moved, everything goes on as it was. Fails once one has.
old_again_home() {
  local unit
  if [ ! -L "$HOME/kin-current" ] || [ ! -f "$HOME/.config/kin/kin-server.env" ]; then return 1; fi
  hold_old_lock
  systemctl --user start kin-server
  for unit in kin-litestream.service kin-backup.timer kin-temp-clean.timer; do
    if systemctl --user --quiet is-enabled "$unit" 2>/dev/null; then
      systemctl --user start "$unit" || say "couldn't start $unit again; start it yourself."
    fi
  done
}

# The version that was chosen, under today's names: never leave it off.
start_home() {
  if systemctl --user --quiet is-active avalon-server; then return 0; fi
  [ -e "$HOME/avalon-current" ] || return 1
  systemctl --user start avalon-server
  if systemctl --user --quiet is-enabled avalon-litestream 2>/dev/null; then systemctl --user start avalon-litestream || true; fi
}

# Whether --finish may delete what the old build used.
new_runs_home() {
  [ -n "$(renamed_home)" ] || die "the server still runs the old build. Nothing changed. Move it first: adopt-kin-host.sh --rehearse"
  systemctl --user --quiet is-active avalon-server || die "avalon-server isn't running. Nothing changed."
}

# What only the old build used, in the account's own home.
finish_home() {
  local file repo
  cd "$HOME"
  repo="$(sed -n 's/^AVALON_REPO=//p' .config/avalon/avalon-server.env | tail -n1)"
  for file in .t3/service.env .config/avalon/backup.env; do
    if [ -f "$file" ]; then sed -i '/^[[:space:]]*\(export[[:space:]]\{1,\}\)\{0,1\}KIN_/d' "$file"; fi
  done
  rm -rf kin-builds .cache/kin-tmp
  rm -f .t3/kin-tools .config/systemd/user/avalon-server.service.d/kin.conf
  git -C "${repo:-$HOME/t3code}" worktree prune
  # No restart, which would cut off running turns: the new build never read any of it.
  systemctl --user daemon-reload
}

# Runs one of this script's functions as an account, in its own session and environment.
HOME_PARTS=(say die add_names fast_forward repo_home renamed_home adopt_clone run_update same_code check_home
  renames hold_old_lock gone stop_home rename_home old_again_home start_home new_runs_home finish_home)
in_home() {
  local account="$1" uid home
  shift
  uid="$(id -u "$account")"
  home="$(getent passwd "$account" | cut -d: -f6)"
  # shellcheck disable=SC2016 # the account's shell expands these.
  setsid -w runuser -u "$account" -- env -i HOME="$home" USER="$account" LOGNAME="$account" \
    PATH="$home/.local/bin:$home/.local/share/mise/shims:/usr/local/bin:/usr/bin:/bin" XDG_RUNTIME_DIR="/run/user/$uid" \
    DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$uid/bus" \
    bash -c 'set -euo pipefail; eval "$1"; shift; "$@"' _ "$(declare -f "${HOME_PARTS[@]}")" "$@" </dev/null
}

# Runs bash code as the new sandbox's account in its work folder, so root never writes through a link
# an agent planted.
as_agent() {
  # shellcheck disable=SC2016 # the account's shell expands these.
  runuser -u avalon-agent -- bash -c 'set -euo pipefail
    cd "$1"
    clear() { if [ -d "$1" ] && [ ! -L "$1" ]; then chmod -R u+rwX "$1"; fi; rm -rf "$1"; }
    # A folder without write permission, like a package cache has, cannot change its parent.
    into() {
      local n=1 to="$2/$3" mode
      while [ -e "$to" ] || [ -L "$to" ]; do n=$((n + 1)); to="$2/$3-$n"; done
      mode="$(stat -c %a "$1")"
      chmod u+w "$1" "$2"
      mv -T "$1" "$to"
      chmod "$mode" "$to"
    }
    eval "$2"' _ "$NEW_AGENT/work" "$@"
}

# What is in a folder: any change to it, or a change taken back, gives another answer.
stamp() { find "$1" -mindepth 1 -printf '%P\t%y\t%m\t%s\t%T@\t%C@\t%l\0' 2>/dev/null | LC_ALL=C sort -z | cksum; }
mark() { printf '%s\n' "$2" >"$1.tmp" && mv -T "$1.tmp" "$1"; }

# put_work <name> <old|new>: puts the whole copy .ready-<name> in place. From the moment the folder is
# away, or never was there, a cut-off run is finished from here; until then its copy is thrown away.
put_work() {
  local new="$NEW_AGENT/work"
  if [ "$2" = new ]; then
    # The new build runs, so an agent may be working in its folder.
    # shellcheck disable=SC2016
    as_agent 'if [ -d "$3" ]; then into ".ready-$3" "$3" from-before-the-move; else mv -T ".ready-$3" "$3"; fi' "$1"
    return
  fi
  # shellcheck disable=SC2016
  as_agent 'if [ -d ".old-$3" ]; then
      for kept in ".old-$3"/from-the-undone-move*; do
        if [ -d "$kept" ] && [ ! -L "$kept" ]; then into "$kept" ".ready-$3" from-the-undone-move; fi
      done
    fi' "$1" &&
    mark "$OLD_AGENT/copied/to/$1" "$(stamp "$new/.ready-$1")" &&
    as_agent 'mv -T ".ready-$3" "$3"; clear ".old-$3"' "$1"
}

# copy_work <old|new>: copies the sandboxed agents' own folders, which no backup has, to where the new
# build looks. A later run copies only what changed since. The argument says which build's agents go on
# from here: theirs is the folder an agent finds, and what the other's wrote in it since is kept inside.
copy_work() {
  local old="$OLD_AGENT/work" new="$NEW_AGENT/work" marks="$OLD_AGENT/copied" folder name item was free need
  [ -n "$(ls -A "$old" 2>/dev/null)" ] || return 0
  [ -d "$new" ] || die "setup.sh made no $new, so the agents' files in $old can't be copied. They are still there."
  mkdir -p "$marks/from" "$marks/to"
  # shellcheck disable=SC2016
  as_agent 'clear .copying'
  while IFS= read -r -d '' folder; do
    name="${folder##*/}"
    # No agent can leave a link or file here from inside its fence. If one is here, it is kept, out of the way.
    for item in "$name" ".ready-$name" ".old-$name"; do
      if [ -L "$new/$item" ] || [ -f "$new/$item" ]; then
        # shellcheck disable=SC2016
        as_agent 'mv -T --backup=numbered "$3" "not-a-folder-${3#.}"' "$item"
      fi
    done
    if [ -d "$new/.ready-$name" ] || [ -d "$new/.old-$name" ]; then
      # shellcheck disable=SC2016
      if [ -d "$new/$name" ]; then as_agent 'clear ".ready-$3"; clear ".old-$3"' "$name"; else put_work "$name" "$1"; fi
    fi
    was="$(stamp "$folder")"
    [ "$was" != "$(cat "$marks/from/$name" 2>/dev/null)" ] || continue
    # A change after the stamp is copied next time. The wait is longer than the clock's smallest step.
    sleep 0.05
    need=$(($(du -s -B1 "$folder" | cut -f1) + SPACE_HEADROOM))
    free="$(df -PB1 "$new" | awk 'NR == 2 { print $4 }')"
    [ "$free" -ge "$need" ] || die "not enough disk space for the agents' files: $new has $(numfmt --to=iec "$free") free and needs $(numfmt --to=iec "$need"). They are still in $old. Free disk space, then run this again."
    # Read from inside the folder, checked there: an agent could put a link in its place meanwhile.
    # posix keeps whole times, and sparse keeps a file with holes as small as it is. 1 is a file that changed while tar read it.
    # shellcheck disable=SC2016
    if ! (cd "$folder" && [ "$(pwd -P)" = "$(cd "$old" && pwd -P)/$name" ] && { tar --sparse --format=posix -cf - . || [ $? -eq 1 ]; }) |
      as_agent 'mkdir -m 0700 .copying; tar -C .copying -xpf -'; then
      as_agent 'clear .copying' || true
      die "couldn't copy $folder to $new. It is still there. Free disk space or fix what tar said, then run this again."
    fi
    # shellcheck disable=SC2016
    as_agent 'mv -T .copying ".ready-$3"' "$name"
    if [ "$1" = old ] && [ -d "$new/$name" ]; then
      if [ "$(stamp "$new/$name")" = "$(cat "$marks/to/$name" 2>/dev/null)" ]; then
        # shellcheck disable=SC2016
        as_agent 'mv -T "$3" ".old-$3"' "$name"
      else
        # shellcheck disable=SC2016
        as_agent 'into "$3" ".ready-$3" from-the-undone-move' "$name"
        say "agents wrote in $new/$name after the move that was undone. Those files are in its from-the-undone-move folder."
      fi
    elif [ "$1" = new ] && [ -d "$new/$name" ]; then
      say "the old agents' last files for $new/$name are in its from-before-the-move folder."
    fi
    put_work "$name" "$1" || die "couldn't put $folder in $new. It is still in the old place; run this again."
    mark "$marks/from/$name" "$was"
  done < <(find "$old" -mindepth 1 -maxdepth 1 -type d ! -name '.*' -print0)
}

finish() {
  [ -L "$(getent passwd "$ACCOUNT" | cut -d: -f6)/avalon-current" ] || die "this host hasn't moved; run it with --rehearse first."
  # The clone this runs from may still be the old one, and then nothing else could run setup.sh.
  if [ -e /root/kin-ops ] && { [ ! -d /root/avalon-ops ] || [[ "$SCRIPT_DIR/" == /root/kin-ops/* ]]; }; then
    die "clone this repository to /root/avalon-ops and run it from there (README.md, \"A host from before the rename\")."
  fi
  in_home "$ACCOUNT" new_runs_home
  # Nothing is deleted before all that agents wrote is copied.
  if [ -f /etc/systemd/system/kin-agent.slice ]; then systemctl stop kin-agent.slice; fi
  copy_work new
  in_home "$ACCOUNT" finish_home
  if [ -f /etc/systemd/system/kin-agent.socket ]; then systemctl disable --now kin-agent.socket; fi
  rm -f /etc/systemd/system/kin-agent.{slice,socket} /etc/systemd/system/kin-agent@.service \
    /etc/apparmor.d/kin-agent-bwrap
  systemctl daemon-reload
  if id -u kin-agent >/dev/null 2>&1; then userdel kin-agent; fi
  # Away in one step, so a run cut off here doesn't take a half-deleted folder for a changed one.
  rm -rf "$OLD_AGENT.done"
  if [ -d "$OLD_AGENT" ]; then mv -T "$OLD_AGENT" "$OLD_AGENT.done"; fi
  rm -rf "$OLD_AGENT.done" /opt/kin-agent /etc/kin-agent /root/kin-ops "$LOG"
  say "done: this host has nothing left from before the rename but its account's name and the values saved in its data. The old build is gone, so --undo-move no longer works."
}

# After a failure once the server was stopped: whatever can run again does, and this says what.
back_up() {
  if in_home "$ACCOUNT" old_again_home; then
    die "$1 No file moved, and what this stopped is on again. Put right what is said above, then run the same command again."
  fi
  if in_home "$ACCOUNT" start_home; then
    die "$1 The server runs again. Put right what is said above, then run the same command again."
  fi
  die "$1 The server is stopped, with its data whole. Put right what is said above, then run the same command again."
}

# move_host <release> --agreed <code> [args]: from the old build to the new one.
move_host() {
  local release="$1" list begun done=0 file
  in_home "$ACCOUNT" check_home "$release" "$3"
  say "installing what the new version needs. The server still runs."
  if [ -L /root/kin-runner-node ] && [ ! -e /root/avalon-runner-node ]; then
    ln -sT "$(readlink -f /root/kin-runner-node)" /root/avalon-runner-node
  fi
  "$SCRIPT_DIR/setup.sh" --agent-only || die "setup.sh couldn't prepare the agents' sandbox; see above. The server still runs. Then run this again."
  # setup.sh leaves the sandbox out where it can't work, and writes the version last. A host that had one
  # would lose its agents.
  if [ -f /etc/systemd/system/kin-agent.socket ] &&
    ! { [ -f /etc/avalon-agent/version ] && systemctl is-active --quiet avalon-agent.socket; }; then
    die "the agents' sandbox couldn't be set up; setup.sh says why above. The server still runs. Put that right, then run this again."
  fi
  in_home "$ACCOUNT" run_update --sync-tools ||
    die "couldn't copy the agents' tools to $NEW_AGENT/tools. Nothing stopped. Free disk space or fix what is said above, then run this again."
  # Copied now, and only what has changed once more when nothing runs. Nothing uses the new sandbox yet.
  if [ -f /etc/systemd/system/avalon-agent.slice ]; then systemctl stop avalon-agent.slice; fi
  copy_work old

  say "looking once more whether the list you agreed to still holds. The server still runs."
  if ! list="$(in_home "$ACCOUNT" run_update "$release" --rehearse "${@:4}" 2>&1)" ||
    ! in_home "$ACCOUNT" same_code "$release" "$3"; then
    printf '%s\n' "$list"
    die "the list isn't the one you said yes to any more. Nothing stopped. Read it above, then run what it says."
  fi

  begun="$(date +%s)"
  say "stopping the server. From here until it says so, Avalon Flow is away."
  in_home "$ACCOUNT" stop_home || back_up "the move didn't start."
  if [ -f /etc/systemd/system/kin-agent.slice ]; then systemctl stop kin-agent.slice || back_up "couldn't stop the old agents."; fi
  # Not `copy_work || …`: bash would then go on after a step in it that failed.
  set +e
  (set -e; copy_work old)
  done=$?
  set -e
  [ "$done" = 0 ] || back_up "the agents' files couldn't all be copied."
  in_home "$ACCOUNT" rename_home || back_up "the files couldn't all get their new names."
  if [ -d /etc/kin-litestream ] && [ ! -e /etc/avalon-litestream ]; then
    for file in /etc/kin-litestream/litestream.{yml,env}; do
      if [ -f "$file" ]; then sed -i 's/KIN_LITESTREAM_/AVALON_LITESTREAM_/g' "$file"; fi
    done
    mv -T /etc/kin-litestream /etc/avalon-litestream
  fi
  "$SCRIPT_DIR/setup.sh" --no-start || say "setup.sh reported problems above; going on, and it runs again at the end."
  in_home "$ACCOUNT" run_update "$@" || done=$?
  # 42: updated, and its sandbox is newer than the one before. setup.sh did that part already.
  if [ "$done" != 0 ] && [ "$done" != 42 ]; then back_up "the update didn't finish."; fi
  say "Avalon Flow is back, on the new version. It was away for $(($(date +%s) - begun)) s."
}

main() {
  local release runs
  [ "$(id -u)" -eq 0 ] || die "run it as root (sudo)."
  case "${1:-}" in
    --finish | --rehearse) ;;
    --agreed) [ -n "${2:-}" ] || die "add the code the rehearsal printed: --agreed <code>. Nothing changed." ;;
    *) die "run it with --rehearse first: it stops nothing, and prints what to run next." ;;
  esac
  # The account can't enter /root, where this is usually typed, and find fails in a folder it can't return to.
  cd /
  # What a killed run started holds it too, until that has ended.
  exec 9>"$LOCK"
  flock -n 9 || die "this script is running already, or a run that was cut off is still ending. Nothing changed. Wait a minute, then run the same command again."
  id -u "$ACCOUNT" >/dev/null 2>&1 || die "there is no $ACCOUNT account here, so nothing to move."
  # The other scripts look for avalon first.
  ! id -u avalon >/dev/null 2>&1 || die "this host also has an avalon account; move it by hand."
  if [ "$1" = --finish ]; then finish; return; fi

  if [ "$1" = --agreed ]; then
    # Goes on when the owner's connection drops, instead of ending with the server stopped.
    trap '' HUP
    (umask 077 && : >>"$LOG")
    exec > >(exec tee --output-error=warn -a "$LOG" 9>&-) 2>&1
    SAID=$!
    trap 'exec >&- 2>&-; wait "$SAID" || true' EXIT
    say "if your connection drops, this goes on by itself. See how it went with: tail $LOG"
  fi

  release="$(git -C "$SCRIPT_DIR" rev-parse HEAD)"
  runs="$(in_home "$ACCOUNT" renamed_home)"
  if [ -n "$runs" ] && [ "$runs" != "$release" ]; then
    die "this host has moved already, and runs ${runs:0:12}. Nothing changed. For a later version, as $ACCOUNT: ~/t3code/ops/avalon/host/update.sh <commit>"
  fi
  in_home "$ACCOUNT" adopt_clone "$release"
  if [ "$1" = --rehearse ]; then
    in_home "$ACCOUNT" run_update "$release" "$@"
    return
  fi

  if [ -z "$runs" ]; then move_host "$release" "$@"; else in_home "$ACCOUNT" run_update "$release" "$@"; fi

  if [ -f /etc/nginx/sites-enabled/kin ] && [ ! -e /etc/nginx/sites-enabled/avalon ]; then
    mv -T /etc/nginx/sites-enabled/kin /etc/nginx/sites-enabled/avalon
  fi
  # The link stays: nginx, until public-address.sh runs again, and every certificate renewal use it.
  if [ -d /var/www/kin-acme ] && [ ! -e /var/www/avalon-acme ]; then mv -T /var/www/kin-acme /var/www/avalon-acme; fi
  if [ -d /var/www/avalon-acme ] && [ ! -e /var/www/kin-acme ]; then ln -sT avalon-acme /var/www/kin-acme; fi
  "$SCRIPT_DIR/setup.sh" || say "setup.sh reported problems above; the server runs. Fix them and run it again: $SCRIPT_DIR/setup.sh"
  if [ -e /etc/nginx/sites-enabled/avalon ]; then say "this host has a public address: run $SCRIPT_DIR/public-address.sh <name> once more, so nginx guards the new addresses."; fi
  say "done. In a few days, when all is well: $SCRIPT_DIR/adopt-kin-host.sh --finish"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then main "$@"; fi
