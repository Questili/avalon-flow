#!/usr/bin/env bash
# Moves a host set up while Avalon was named Kin onto today's names, once, before its first update
# to a renamed release. Run as root from the root-owned clone, checked out at that release:
#
#   sudo /root/avalon-ops/ops/avalon/host/adopt-kin-host.sh            moves it
#   sudo /root/avalon-ops/ops/avalon/host/adopt-kin-host.sh --finish   days after the update, cleans up
#
# Stops the server, moves the files update.sh and the units look for, renames the `kin` account to
# `avalon`, then runs setup.sh, which starts the same build again under avalon-server. Keeps the
# account's home folder where it is, ~/.t3 and the build that runs now. Safe to run again after a
# failure. The old settings, builds and agent sandbox stay for going back, until --finish.
set -euo pipefail

OLD_ACCOUNT=kin
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

say() { echo "adopt-kin-host.sh: $*" >&2; }
die() { say "$*"; exit 1; }

# What the account does in its own home, so root never follows a link it planted. $1: the release.
adopt_home() {
  local release="$1" unit file repo node dest item
  cd "$HOME"
  move() {
    [ -e "$1" ] || [ -L "$1" ] || return 0
    if [ -e "$2" ] || [ -L "$2" ]; then die "both ~/$1 and ~/$2 exist; remove the wrong one, then run this again."; fi
    mkdir -p "$(dirname "$2")"
    mv -T "$1" "$2"
  }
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

  if [ -e .t3/.kin-state.lock ]; then
    exec 8>>.t3/.kin-state.lock
    flock -n 8 || die "an update or restore is running (.kin-state.lock is held). Nothing changed."
  fi
  repo="$(sed -n 's/^\(KIN\|AVALON\)_REPO=//p' .config/kin/kin-server.env .config/avalon/avalon-server.env 2>/dev/null | tail -n1)" || true
  repo="${repo:-$HOME/t3code}"
  [ -z "$(git -C "$repo" status --porcelain --untracked-files=no)" ] || die "$repo has changes. Nothing changed."
  git -C "$repo" fetch origin "+refs/heads/main:refs/remotes/origin/main"
  git -C "$repo" merge-base --is-ancestor HEAD "$release" || die "$repo can't fast-forward to $release. Nothing changed."

  for unit in kin-backup.timer kin-temp-clean.timer kin-litestream.service kin-server.service; do
    systemctl --user cat "$unit" >/dev/null 2>&1 || continue
    systemctl --user disable --now "$unit" || die "couldn't stop $unit. Its files are where they were."
  done
  for unit in kin-server kin-litestream kin-backup; do
    [ "$(systemctl --user show -P MainPID "$unit")" = 0 ] || die "$unit is still running. Its files are where they were."
  done

  if [ "$(git -C "$repo" branch --show-current)" = kin ]; then git -C "$repo" branch -M kin main; fi
  git -C "$repo" merge -q --ff-only "$release"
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

# Gives the account its new name. Its uid, files and home folder stay: saved chats, agent sessions
# and builds hold paths in that folder. /home/avalon leads there, and marks a rename under way.
rename_account() {
  local uid="$1" home="$2" file
  if [ ! -e /home/avalon ]; then ln -sT "$home" /home/avalon; fi
  if id -u "$OLD_ACCOUNT" >/dev/null 2>&1; then
    loginctl disable-linger "$OLD_ACCOUNT"
    systemctl stop "user@$uid.service"
    if ! usermod -l avalon "$OLD_ACCOUNT"; then
      loginctl enable-linger "$OLD_ACCOUNT"
      die "couldn't rename the $OLD_ACCOUNT account, so the server is stopped. Someone may be signed in as it: 'ps -u $OLD_ACCOUNT' lists what runs. End that, then run this again."
    fi
  fi
  if getent group "$OLD_ACCOUNT" >/dev/null; then groupmod -n avalon "$OLD_ACCOUNT"; fi
  for file in /etc/subuid /etc/subgid; do
    if [ -f "$file" ]; then sed -i "s/^$OLD_ACCOUNT:/avalon:/" "$file"; fi
  done
  file=/var/spool/cron/crontabs
  if [ -f "$file/$OLD_ACCOUNT" ] && [ ! -e "$file/avalon" ]; then mv -T "$file/$OLD_ACCOUNT" "$file/avalon"; fi
  file=/etc/systemd/system/kin-agent.socket
  if [ -f "$file" ]; then
    sed -i "s/^\(SocketUser\|SocketGroup\)=$OLD_ACCOUNT\$/\1=avalon/" "$file"
    systemctl daemon-reload
  fi
  file="$(grep -rlw "$OLD_ACCOUNT" /etc/ssh/sshd_config /etc/ssh/sshd_config.d /etc/sudoers.d 2>/dev/null | tr '\n' ' ')" || true
  if [ -n "$file" ]; then say "these still name the $OLD_ACCOUNT account; look at them before you sign out: $file"; fi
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
    bash -c 'set -euo pipefail; eval "$1"; shift; "$@"' _ "$(declare -f say die adopt_home finish_home)" "$@" </dev/null
}

# What only the old build used, in the account's own home.
finish_home() {
  local file repo
  cd "$HOME"
  [[ "$(readlink -f avalon-current)" == "$(readlink -f "$HOME")"/avalon-builds/* ]] ||
    die "the server still runs the old build; run update.sh first. Nothing changed."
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
  id -u avalon >/dev/null 2>&1 || die "there is no avalon account; run this without --finish first."
  # The clone this runs from may still be the old one, and then nothing else could run setup.sh.
  if [ -e /root/kin-ops ] && { [ ! -d /root/avalon-ops ] || [[ "$SCRIPT_DIR/" == /root/kin-ops/* ]]; }; then
    die "clone this repository to /root/avalon-ops and run it from there (README.md, \"A host from before the rename\")."
  fi
  in_home avalon finish_home
  if [ -f /etc/systemd/system/kin-agent.socket ]; then systemctl disable --now kin-agent.socket; fi
  rm -f /etc/systemd/system/kin-agent.{slice,socket} /etc/systemd/system/kin-agent@.service \
    /etc/apparmor.d/kin-agent-bwrap
  systemctl daemon-reload
  if id -u kin-agent >/dev/null 2>&1; then userdel kin-agent; fi
  rm -rf /var/lib/kin-agent /opt/kin-agent /etc/kin-agent /root/kin-ops
  say "done: this host has nothing left from before the rename but the values saved in its data."
}

main() {
  local home uid release file
  [ "$(id -u)" -eq 0 ] || die "run it as root (sudo)."
  case "${1:-}" in
    --finish) finish; return ;;
    "") ;;
    *) die "unknown argument '$1'; the only one is --finish." ;;
  esac
  release="$(git -C "$SCRIPT_DIR" rev-parse HEAD)"
  if id -u "$OLD_ACCOUNT" >/dev/null 2>&1; then
    ! id -u avalon >/dev/null 2>&1 || die "this host also has an avalon account; move it by hand."
    ! getent group avalon >/dev/null || die "this host already has an avalon group; move it by hand."
    in_home "$OLD_ACCOUNT" adopt_home "$release"
    uid="$(id -u "$OLD_ACCOUNT")"
    home="$(getent passwd "$OLD_ACCOUNT" | cut -d: -f6)"
  else
    [ -L /home/avalon ] || die "there is no $OLD_ACCOUNT account here, so nothing to move."
    uid="$(id -u avalon)"
    home="$(readlink -f /home/avalon)"
  fi
  rename_account "$uid" "$home"

  if [ -d /etc/kin-litestream ] && [ ! -e /etc/avalon-litestream ]; then
    mv -T /etc/kin-litestream /etc/avalon-litestream
    for file in /etc/avalon-litestream/litestream.{yml,env}; do
      if [ -f "$file" ]; then sed -i 's/KIN_LITESTREAM_/AVALON_LITESTREAM_/g' "$file"; fi
    done
  fi
  if [ -L /root/kin-runner-node ] && [ ! -e /root/avalon-runner-node ]; then
    ln -sT "$(readlink -f /root/kin-runner-node)" /root/avalon-runner-node
  fi
  if [ -f /etc/nginx/sites-enabled/kin ] && [ ! -e /etc/nginx/sites-enabled/avalon ]; then
    mv -T /etc/nginx/sites-enabled/kin /etc/nginx/sites-enabled/avalon
  fi

  say "files moved and the account is now avalon; setup.sh starts the server again."
  "$SCRIPT_DIR/setup.sh" ||
    say "setup.sh reported problems above; fix them and run it again: $SCRIPT_DIR/setup.sh"
  say "now update, as avalon: ~/t3code/ops/avalon/host/update.sh $release"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then main "$@"; fi
