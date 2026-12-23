#!/usr/bin/env bash
# Moves a host set up while Avalon was named Kin onto today's names, once, before its first update
# to a renamed release. Run as root from the root-owned clone, checked out at that release:
#
#   sudo /root/avalon-ops/ops/avalon/host/adopt-kin-host.sh            moves it
#   sudo /root/avalon-ops/ops/avalon/host/adopt-kin-host.sh            right after the update, again
#   sudo /root/avalon-ops/ops/avalon/host/adopt-kin-host.sh --finish   days after the update, cleans up
#
# Stops the server, moves the files update.sh and the units look for, then runs setup.sh, which
# starts the same build again under avalon-server, and copies the sandboxed agents' files. The old
# build keeps writing those in the old sandbox until the update, so the second run copies what
# changed since. Keeps the `kin` account, ~/.t3 and the build that runs now. Safe to run again after
# a failure. The old settings, builds and agent sandbox stay for going back, until --finish.
set -euo pipefail

ACCOUNT=kin
OLD_AGENT=/var/lib/kin-agent
NEW_AGENT=/var/lib/avalon-agent
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

say() { echo "adopt-kin-host.sh: $*" >&2; }
die() { say "$*"; exit 1; }

# Adds AVALON_X beside each KIN_X in an environment file. The old build still reads KIN_X.
add_names() {
  local lines line
  [ -f "$1" ] || return 0
  lines="$(sed -n 's/^[[:space:]]*\(export[[:space:]]\{1,\}\)\{0,1\}KIN_\([A-Za-z0-9_]*=.*\)$/AVALON_\2/p' "$1")"
  [ -n "$lines" ] || return 0
  if [ -n "$(tail -c1 "$1")" ]; then echo >>"$1"; fi
  while IFS= read -r line; do
    grep -Eq "^[[:space:]]*(export[[:space:]]+)?${line%%=*}=" "$1" || printf '%s\n' "$line" >>"$1"
  done <<<"$lines"
}

# What the account does in its own home, so root never follows a link it planted. $1: the release.
adopt_home() {
  local release="$1" unit file repo node dest item stopped=()
  cd "$HOME"
  # Until a file moves, the host goes on as it was.
  back_on() {
    for unit in ${stopped[@]+"${stopped[@]}"}; do
      systemctl --user enable --now "$unit" || say "couldn't start $unit again; start it yourself."
    done
    die "$* No file moved, and what this stopped is on again."
  }
  stop() {
    systemctl --user cat "$1" >/dev/null 2>&1 || return 0
    if systemctl --user --quiet is-enabled "$1" || systemctl --user --quiet is-active "$1"; then stopped+=("$1"); fi
    systemctl --user disable --now "$1" || back_on "couldn't stop $1."
  }
  gone() { [ "$(systemctl --user show -P MainPID "$1")" = 0 ] || back_on "$1 is still running."; }
  move() {
    [ -e "$1" ] || [ -L "$1" ] || return 0
    if [ -e "$2" ] || [ -L "$2" ]; then die "both ~/$1 and ~/$2 exist; remove the wrong one, then run this again."; fi
    mkdir -p "$(dirname "$2")"
    mv -T "$1" "$2"
  }

  if [ -e .t3/.kin-state.lock ]; then
    exec 8>>.t3/.kin-state.lock
    flock -n 8 || die "an update or restore is running (.kin-state.lock is held). Nothing changed."
  fi
  repo="$(sed -n 's/^\(KIN\|AVALON\)_REPO=//p' .config/kin/kin-server.env .config/avalon/avalon-server.env 2>/dev/null | tail -n1)" || true
  repo="${repo:-$HOME/t3code}"
  [ -z "$(git -C "$repo" status --porcelain --untracked-files=no)" ] || die "$repo has changes. Nothing changed."
  git -C "$repo" fetch origin "+refs/heads/main:refs/remotes/origin/main"
  if ! git -C "$repo" merge-base --is-ancestor HEAD "$release"; then
    # update-kin-host.sh left the clone on an urgent fix's branch. Pushed, so leaving it loses nothing.
    [ -n "$(git -C "$repo" branch -r --contains HEAD)" ] || die "$repo has commits that aren't on origin. Nothing changed."
    say "this host runs an urgent fix ($(git -C "$repo" rev-parse --short=12 HEAD)) from its own branch. Check that $release has that fix too."
  fi

  # The backup first, once nothing can start one: it can take long, and the server stays up meanwhile.
  stop kin-backup.timer
  gone kin-backup
  for unit in kin-temp-clean.timer kin-litestream.service kin-server.service; do stop "$unit"; done
  for unit in kin-server kin-litestream; do gone "$unit"; done

  if [ "$(git -C "$repo" branch --show-current)" = kin ]; then git -C "$repo" branch -M kin main; fi
  git -C "$repo" checkout -q -B main "$release"
  move .config/kin .config/avalon
  move .config/avalon/kin-server.env .config/avalon/avalon-server.env
  move kin-current avalon-current
  move kin-update-backups avalon-update-backups
  move .t3/userdata/kin-backup-status.json .t3/userdata/avalon-backup-status.json
  if [ ! -L .t3/kin-tools ]; then
    move .t3/kin-tools .t3/avalon-tools
    if [ -d .t3/avalon-tools ]; then ln -s avalon-tools .t3/kin-tools; fi
  fi
  add_names .t3/service.env
  add_names .config/avalon/backup.env
  # backup.sh prunes by this name.
  if [ -f .config/avalon/backup.env ]; then
    dest="$(sed -n 's/^[[:space:]]*\(export[[:space:]]\{1,\}\)\{0,1\}AVALON_BACKUP_DEST=//p' .config/avalon/backup.env | tail -n1)"
    dest="${dest%[\"\']}"; dest="${dest#[\"\']}"
    if [ -n "$dest" ] && [ ! -d "$dest" ]; then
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
    "Environment=KIN_ENABLED=true" "Environment=KIN_REPO=$repo" "Environment=KIN_CHECKOUT=%h/avalon-current" \
    "Environment=KIN_NODE_VERSION=$node" >.config/systemd/user/avalon-server.service.d/kin.conf
  rm -f .config/systemd/user/kin-{server,litestream,backup,temp-clean}.{service,timer} .local/bin/kin
  systemctl --user daemon-reload
}

# Runs one of this script's functions as an account, in its own session and environment.
in_home() {
  local account="$1" uid home
  shift
  uid="$(id -u "$account")"
  home="$(getent passwd "$account" | cut -d: -f6)"
  # shellcheck disable=SC2016 # the account's shell expands these.
  setsid -w runuser -u "$account" -- env -i HOME="$home" USER="$account" LOGNAME="$account" \
    PATH=/usr/local/bin:/usr/bin:/bin XDG_RUNTIME_DIR="/run/user/$uid" \
    DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$uid/bus" \
    bash -c 'set -euo pipefail; eval "$1"; shift; "$@"' _ "$(declare -f say die add_names adopt_home runs_new_build finish_home)" "$@" </dev/null
}

# update.sh has put a renamed build in place.
runs_new_build() { [[ "$(readlink -f "$HOME/avalon-current")" == "$(readlink -f "$HOME")"/avalon-builds/* ]]; }

# changed <folder> <mark>: something in it changed after the mark, or there is no mark.
changed() { [ ! -e "$2" ] || [ -n "$(find "$1" -cnewer "$2" -print -quit)" ]; }

# Runs bash code as the new sandbox's account in its work folder, so root never writes through a link
# an agent planted.
as_agent() {
  # shellcheck disable=SC2016 # the account's shell expands these.
  runuser -u avalon-agent -- bash -c 'set -euo pipefail; cd "$1"; eval "$2"' _ "$NEW_AGENT/work" "$@"
}

# Copies the sandboxed agents' own folders, which no backup has, to where the new build looks. A
# later run copies only the folders that changed since. One that changed in both places is kept in
# both versions.
copy_work() {
  local old="$OLD_AGENT/work" new="$NEW_AGENT/work" marks="$OLD_AGENT/copied" folder name into
  [ -n "$(ls -A "$old" 2>/dev/null)" ] || return 0
  [ -d "$new" ] || die "setup.sh made no $new, so the agents' files in $old can't be copied. They are still there."
  mkdir -p "$marks/from" "$marks/to"
  while IFS= read -r -d '' folder; do
    name="${folder##*/}"
    changed "$folder" "$marks/from/$name" || continue
    # A change after the mark is copied next time. The wait is longer than the clock's smallest step.
    touch "$marks/copying"
    sleep 0.05
    # 1 is a file that changed while tar read it.
    # shellcheck disable=SC2016
    { tar -C "$folder" -cf - . || [ $? -eq 1 ]; } |
      as_agent 'if [ -d .copying ]; then chmod -R u+rwX .copying; fi
        rm -rf .copying; mkdir -m 0700 .copying; tar -C .copying -xpf -' ||
      die "couldn't copy $folder to $new. It is still there; free disk space or fix what tar said, then run this again."
    into="$name"
    if [ -d "$new/$name" ] && changed "$new/$name" "$marks/to/$name"; then
      into="$name/from-before-the-update"
      say "$new/$name changed in both sandboxes; the old one's files are in its from-before-the-update folder."
    fi
    # The folder itself stays: an agent may already be working in it.
    # shellcheck disable=SC2016
    as_agent 'if [ -d "$3" ]; then chmod -R u+rwX "$3"; else mkdir -m 0700 "$3"; fi
      find "$3" -mindepth 1 -maxdepth 1 -exec rm -rf {} +
      while IFS= read -r -d "" item; do
        mode="$(stat -c %a "$item")"
        # A read-only folder, like a package cache has, does not move until it is writable.
        if [ -d "$item" ] && [ ! -L "$item" ]; then chmod u+w "$item"; fi
        mv -t "$3" "$item"
        if [ ! -L "$3/${item##*/}" ]; then chmod "$mode" "$3/${item##*/}"; fi
      done < <(find .copying -mindepth 1 -maxdepth 1 -print0)
      rm -rf .copying' "$into" || die "couldn't put $folder in $new/$into. It is still in the old place; run this again."
    mv -T "$marks/copying" "$marks/from/$name"
    # A folder kept in both versions stays marked as changed, so no later run replaces the new one.
    if [ "$into" = "$name" ]; then touch "$marks/to/$name"; fi
  done < <(find "$old" -mindepth 1 -maxdepth 1 -type d ! -name '.*' -print0)
}

# What only the old build used, in the account's own home.
finish_home() {
  local file repo
  cd "$HOME"
  runs_new_build || die "the server still runs the old build; run update.sh first. Nothing changed."
  systemctl --user --quiet is-active avalon-server || die "avalon-server isn't running. Nothing changed."
  repo="$(sed -n 's/^AVALON_REPO=//p' .config/avalon/avalon-server.env | tail -n1)"
  for file in .t3/service.env .config/avalon/backup.env; do
    if [ -f "$file" ]; then sed -i '/^[[:space:]]*\(export[[:space:]]\{1,\}\)\{0,1\}KIN_/d' "$file"; fi
  done
  rm -rf kin-builds .cache/kin-tmp
  rm -f .t3/kin-tools .config/systemd/user/avalon-server.service.d/kin.conf
  git -C "${repo:-$HOME/t3code}" worktree prune
  systemctl --user daemon-reload
  systemctl --user restart avalon-server
}

finish() {
  [ -L "$(getent passwd "$ACCOUNT" | cut -d: -f6)/avalon-current" ] || die "this host hasn't moved; run this without --finish first."
  # The clone this runs from may still be the old one, and then nothing else could run setup.sh.
  if [ -e /root/kin-ops ] && { [ ! -d /root/avalon-ops ] || [[ "$SCRIPT_DIR/" == /root/kin-ops/* ]]; }; then
    die "clone this repository to /root/avalon-ops and run it from there (README.md, \"A host from before the rename\")."
  fi
  in_home "$ACCOUNT" finish_home
  if [ -f /etc/systemd/system/kin-agent.socket ]; then systemctl disable --now kin-agent.socket; fi
  if [ -f /etc/systemd/system/kin-agent.slice ]; then systemctl stop kin-agent.slice; fi
  copy_work
  rm -f /etc/systemd/system/kin-agent.{slice,socket} /etc/systemd/system/kin-agent@.service \
    /etc/apparmor.d/kin-agent-bwrap
  systemctl daemon-reload
  if id -u kin-agent >/dev/null 2>&1; then userdel kin-agent; fi
  rm -rf "$OLD_AGENT" /opt/kin-agent /etc/kin-agent /root/kin-ops
  say "done: this host has nothing left from before the rename but its account's name and the values saved in its data."
}

main() {
  local release file
  [ "$(id -u)" -eq 0 ] || die "run it as root (sudo)."
  case "${1:-}" in
    --finish) finish; return ;;
    "") ;;
    *) die "unknown argument '$1'; the only one is --finish." ;;
  esac
  release="$(git -C "$SCRIPT_DIR" rev-parse HEAD)"
  id -u "$ACCOUNT" >/dev/null 2>&1 || die "there is no $ACCOUNT account here, so nothing to move."
  # The other scripts look for avalon first.
  ! id -u avalon >/dev/null 2>&1 || die "this host also has an avalon account; move it by hand."
  if in_home "$ACCOUNT" runs_new_build; then
    copy_work
    say "this host has moved and updated, and the agents' files are copied. Once it has run well for a few days: $SCRIPT_DIR/adopt-kin-host.sh --finish"
    return
  fi
  in_home "$ACCOUNT" adopt_home "$release"

  if [ -d /etc/kin-litestream ] && [ ! -e /etc/avalon-litestream ]; then
    for file in /etc/kin-litestream/litestream.{yml,env}; do
      if [ -f "$file" ]; then sed -i 's/KIN_LITESTREAM_/AVALON_LITESTREAM_/g' "$file"; fi
    done
    mv -T /etc/kin-litestream /etc/avalon-litestream
  fi
  if [ -L /root/kin-runner-node ] && [ ! -e /root/avalon-runner-node ]; then
    ln -sT "$(readlink -f /root/kin-runner-node)" /root/avalon-runner-node
  fi
  if [ -f /etc/nginx/sites-enabled/kin ] && [ ! -e /etc/nginx/sites-enabled/avalon ]; then
    mv -T /etc/nginx/sites-enabled/kin /etc/nginx/sites-enabled/avalon
  fi
  # The link stays: nginx, until public-address.sh runs again, and every certificate renewal use it.
  if [ -d /var/www/kin-acme ] && [ ! -e /var/www/avalon-acme ]; then mv -T /var/www/kin-acme /var/www/avalon-acme; fi
  if [ -d /var/www/avalon-acme ] && [ ! -e /var/www/kin-acme ]; then ln -sT avalon-acme /var/www/kin-acme; fi

  say "files moved; setup.sh starts the server again."
  "$SCRIPT_DIR/setup.sh" ||
    die "setup.sh reported problems above, so this host isn't ready to update. Fix them, then run this script again, not setup.sh alone: it also copies the agents' files. $SCRIPT_DIR/adopt-kin-host.sh"
  copy_work
  say "now update, as $ACCOUNT: ~/t3code/ops/avalon/host/update.sh $release"
  say "then, as root, run this script again: it copies what agents wrote until the update."
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then main "$@"; fi
